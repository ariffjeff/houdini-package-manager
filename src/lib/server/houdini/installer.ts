import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { discoverHoudiniWorkspace } from './discovery.js';
import { ensureVersionedGitCheckout } from './git-checkout.js';
import { getPluginCatalog } from '../../plugin-discovery/catalog.js';
import { runHconfig } from './hconfig.js';
import { runPluginAction, writableUserPackageDirectory } from './plugin-actions.js';
import { migratePluginConfigs } from './plugin-migrator.js';
import { ingestPackageConfig, inspectPackageConfig } from '../../houdini/package-ingester.js';
import { parseGithubRepositoryUrl } from '../plugin-discovery/github.js';
import { resolvePluginRepository } from '../plugin-discovery/discovery.js';
import {
	preflightPluginDestination,
	revalidatePluginDestination,
	prepareExistingDestinationContents
} from './destination-preflight.js';
import type {
	HoudiniInstall,
	InstallPluginRequest,
	InstallPluginResponse,
	PluginRecord,
	HoudiniPluginAction,
	HoudiniPluginActionResponse
} from '../../houdini/types.js';
import type { InstallProgress } from '../../houdini/types.js';

type InstallablePlugin = Pick<PluginRecord, 'id' | 'name' | 'packageFile' | 'repositoryUrl'> & {
	availableVersions?: string[];
	gitCommit?: string | null;
	pinnedCommit?: string;
	manifestBlobSha?: string;
	pinnedTag?: string;
	provenanceByVersion?: Record<
		string,
		{
			commit: string;
			manifestBlobSha?: string;
		}
	>;
};

export { expandWindowsShortPaths } from './hconfig.js';

export async function installHoudiniPlugin(
	request: InstallPluginRequest,
	signal?: AbortSignal,
	onProgress?: (progress: InstallProgress) => void
): Promise<InstallPluginResponse> {
	validateInstallPluginRequest(request);
	throwIfAborted(signal);

	const current = await discoverHoudiniWorkspace();
	const plugin = await resolveInstallablePlugin(request, current.plugins);
	if (!plugin.repositoryUrl)
		throw new Error(`${plugin.name} does not have a discoverable Git repository.`);
	const requestedVersionIsAvailable = (plugin.availableVersions ?? []).includes(request.version);
	const versionIsAllowed = requestedVersionIsAvailable || plugin.gitCommit === request.version;
	if (!versionIsAllowed) {
		throw new Error(`${request.version} is not an available Git version for ${plugin.name}.`);
	}
	if (!isSafePackageFile(plugin.packageFile)) {
		throw new Error('The selected Houdini package manifest path is invalid.');
	}

	const installs = selectInstalls(current.installs, request);
	if (!installs.length) throw new Error('No Houdini install matched the requested scope.');
	const pluginRoot = path.normalize(request.destinationPath);
	const destinationPreflight = await preflightPluginDestination({
		destinationPath: pluginRoot,
		repositoryUrl: plugin.repositoryUrl,
		packageFile: plugin.packageFile
	});
	const verifiedDestinationPreflight = await revalidatePluginDestination(
		request,
		destinationPreflight,
		plugin.repositoryUrl,
		plugin.packageFile
	);
	if (
		verifiedDestinationPreflight.state === 'unknown' &&
		request.existingContentsAction !== 'archive'
	) {
		throw new Error('Existing unknown plugin contents require explicit archive approval.');
	}
	if (verifiedDestinationPreflight.state === 'collection-root') {
		throw new Error(
			'The selected destination appears to contain multiple plugin payloads. Choose the specific plugin folder.'
		);
	}
	const selectedProvenance =
		plugin.provenanceByVersion?.[request.version] ??
		(request.version === plugin.pinnedCommit && plugin.pinnedCommit
			? {
					commit: plugin.pinnedCommit,
					manifestBlobSha: plugin.manifestBlobSha
				}
			: request.version === plugin.pinnedTag && plugin.pinnedCommit
				? {
						commit: plugin.pinnedCommit,
						manifestBlobSha: plugin.manifestBlobSha
					}
				: undefined);
	const checkoutVersion = request.resolvedCommit ?? request.version;
	const pinnedCommit = request.resolvedCommit ?? selectedProvenance?.commit;
	const provenance = await ensureVersionedGitCheckout(
		plugin.repositoryUrl,
		checkoutVersion,
		pluginRoot,
		signal,
		pinnedCommit,
		selectedProvenance?.manifestBlobSha,
		plugin.packageFile,
		onProgress
	);
	const repositoryPath = provenance.payloadPath;
	const existingDestinationResult = await prepareExistingDestinationContents(
		{ ...request, resolvedCommit: provenance.commit },
		verifiedDestinationPreflight
	);
	const manifestText =
		request.correctedConfigText ??
		(await readFile(path.join(repositoryPath, plugin.packageFile), 'utf8'));
	const derivedContent =
		request.generatedConfigText !== undefined || request.correctedConfigText !== undefined;
	const ingestionOptions = {
		hpath: repositoryPath,
		...(request.correctedConfigText !== undefined ? { applyPathFixes: false } : {}),
		...(request.includeHpmMetadata === false
			? {}
			: {
					hpm: {
						managed: true,
						repository: plugin.repositoryUrl,
						version: request.version,
						...(provenance.commit ? { commit: provenance.commit } : {}),
						resolvedCommit: provenance.commit,
						resolvedPath: repositoryPath,
						...(derivedContent
							? {
									contentSource:
										request.generatedConfigText !== undefined ? 'generated' : 'corrected',
									derived: true,
									blobVerified: false,
									verified: false
								}
							: provenance.manifestBlobSha
								? { manifestBlobSha: provenance.manifestBlobSha }
								: {}),
						...(!derivedContent && provenance.hasCuratedProvenance
							? {
									verified: provenance.verified,
									approvedCommit: provenance.approvedCommit,
									approvedManifestBlobSha: provenance.approvedManifestBlobSha
								}
							: {})
					}
				})
	};
	const generatedInspection =
		request.generatedConfigText !== undefined
			? inspectPackageConfig(request.generatedConfigText)
			: undefined;
	const ingestion = generatedInspection
		? ingestPackageConfig(request.generatedConfigText!, ingestionOptions)
		: ingestPackageConfig(manifestText, ingestionOptions);
	if (!ingestion.config) {
		const fatalIssues = ingestion.inspection.issues
			.filter((issue) => issue.severity === 'fatal')
			.map((issue) => issue.message);
		throw new Error(
			`Cannot install ${plugin.name}: ${fatalIssues.join(' ') || 'the package manifest could not be ingested.'}`
		);
	}

	onProgress?.({
		stage: 'installing',
		percentage: 0,
		message: 'Installing package configuration…'
	});
	const payloads: Array<{
		installId: string;
		packagePath: string;
		payloadPath: string;
		resolvedCommit: string;
		resolvedVersion: string;
	}> = [];
	for (const install of installs) {
		throwIfAborted(signal);
		const installIndex = installs.indexOf(install);
		const packageDirectory = await writableUserPackageDirectory(install);
		await mkdir(packageDirectory, { recursive: true });
		const existingTarget = current.targets.find(
			(target) =>
				target.pluginId === plugin.id &&
				target.installId === install.id &&
				target.packagePath &&
				path.normalize(path.dirname(target.packagePath)) === path.normalize(packageDirectory)
		);
		const packagePath =
			existingTarget?.packagePath ?? path.join(packageDirectory, plugin.packageFile);
		await mkdir(path.dirname(packagePath), { recursive: true });
		await writeManagedPackage(packagePath, ingestion.config, signal, ingestion.text);
		payloads.push({
			installId: install.id,
			packagePath,
			payloadPath: repositoryPath,
			resolvedCommit: provenance.commit,
			resolvedVersion: request.version
		});
		onProgress?.({
			stage: 'installing',
			percentage: Math.round(((installIndex + 1) / installs.length) * 100),
			message: `Installing package config ${installIndex + 1} of ${installs.length}…`
		});
	}

	throwIfAborted(signal);
	const discovery = await discoverHoudiniWorkspace();
	const targetLabel =
		installs.length === current.installs.length
			? 'all detected Houdini installs'
			: installs.map((install) => install.label).join(', ');
	const provenanceMessage = provenance.hasCuratedProvenance
		? provenance.verified
			? ' Verified against curated provenance.'
			: ' Install completed; unverified against the curated pin.'
		: provenance.commit
			? ` Verified commit ${provenance.commit.slice(0, 7)}.`
			: '';
	return {
		message: `${plugin.name} ${request.version} installed for ${targetLabel} at ${repositoryPath}.${provenanceMessage}`,
		discovery,
		resolvedVersion: request.version,
		resolvedCommit: provenance.commit,
		resolvedPath: repositoryPath,
		...(existingDestinationResult.archivePath
			? { archivePath: existingDestinationResult.archivePath }
			: {}),
		...(existingDestinationResult.adoptedCommit
			? { adoptedCommit: existingDestinationResult.adoptedCommit }
			: {}),
		payloads
	};
}

export async function runHoudiniPluginAction(
	request: HoudiniPluginAction,
	signal?: AbortSignal
): Promise<HoudiniPluginActionResponse> {
	if (request?.action === 'migrate-configs') return migratePluginConfigs(request);
	if (request?.action === 'run-hconfig') return runHconfig(request, signal);
	return runPluginAction(
		request as Exclude<HoudiniPluginAction, { action: 'migrate-configs' | 'run-hconfig' }>
	);
}

export function validateInstallPluginRequest(request: InstallPluginRequest): void {
	if (!request || typeof request !== 'object') {
		throw new Error('Install request must be an object.');
	}
	if (
		(request.pluginId !== undefined &&
			(typeof request.pluginId !== 'string' || !request.pluginId.trim())) ||
		(request.repositoryUrl !== undefined &&
			(typeof request.repositoryUrl !== 'string' || !request.repositoryUrl.trim()))
	) {
		throw new Error('A valid plugin id or GitHub repository URL is required.');
	}
	if (
		request.generatedConfigText !== undefined &&
		typeof request.generatedConfigText !== 'string'
	) {
		throw new Error('A generated package manifest must be JSON text.');
	}
	if (
		request.correctedConfigText !== undefined &&
		typeof request.correctedConfigText !== 'string'
	) {
		throw new Error('A corrected package manifest must be JSON text.');
	}
	if (Boolean(request.pluginId) === Boolean(request.repositoryUrl)) {
		throw new Error('Provide exactly one plugin id or GitHub repository URL.');
	}
	if (request.packageFile !== undefined && !isSafePackageFile(request.packageFile)) {
		throw new Error('A valid Houdini package filename is required.');
	}
	if (
		typeof request.version !== 'string' ||
		!request.version.trim() ||
		/[\0\r\n]/.test(request.version) ||
		request.version.startsWith('-')
	) {
		throw new Error('A valid plugin version tag is required.');
	}
	if (
		request.resolvedCommit !== undefined &&
		(typeof request.resolvedCommit !== 'string' ||
			!/^[0-9a-f]{7,64}$/i.test(request.resolvedCommit.trim()))
	) {
		throw new Error('A valid resolved plugin commit is required.');
	}
	if (
		request.existingContentsAction !== undefined &&
		request.existingContentsAction !== 'adopt-known-git' &&
		request.existingContentsAction !== 'archive'
	) {
		throw new Error('A valid existing destination contents action is required.');
	}
	if (
		request.destinationFingerprint !== undefined &&
		(typeof request.destinationFingerprint !== 'string' ||
			!/^[0-9a-f]{64}$/i.test(request.destinationFingerprint))
	) {
		throw new Error('A valid destination preflight fingerprint is required.');
	}
	if (
		request.archiveId !== undefined &&
		(typeof request.archiveId !== 'string' ||
			!/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(request.archiveId))
	) {
		throw new Error('A valid existing destination archive id is required.');
	}
	if (
		!Array.isArray(request.installIds) ||
		!request.installIds.length ||
		request.installIds.some((installId) => typeof installId !== 'string' || !installId.trim())
	) {
		throw new Error('At least one Houdini install id is required.');
	}
	if (new Set(request.installIds).size !== request.installIds.length) {
		throw new Error('Houdini install ids must be unique.');
	}
	if (
		typeof request.destinationPath !== 'string' ||
		!request.destinationPath.trim() ||
		/[\0\r\n]/.test(request.destinationPath) ||
		!path.isAbsolute(request.destinationPath)
	) {
		throw new Error('An absolute plugin destination path is required.');
	}
}

function isSafePackageFile(value: string): boolean {
	const normalized = value.replaceAll('\\', '/');
	const segments = normalized.split('/');
	return (
		Boolean(normalized.trim()) &&
		normalized === normalized.replace(/^\.\//, '') &&
		!path.posix.isAbsolute(normalized) &&
		!segments.some((segment) => !segment || segment === '.' || segment === '..') &&
		normalized.toLowerCase().endsWith('.json') &&
		!normalized.includes('\0') &&
		!/[\r\n]/.test(normalized)
	);
}

async function resolveInstallablePlugin(
	request: InstallPluginRequest,
	plugins: PluginRecord[]
): Promise<InstallablePlugin> {
	if (request.pluginId) {
		const plugin = plugins.find((candidate) => candidate.id === request.pluginId);
		if (!plugin) throw new Error(`Plugin ${request.pluginId} was not found in the discovery scan.`);
		const catalogEntry = findCatalogEntry(plugin.repositoryUrl);
		const availableVersions = catalogEntry
			? [
					...new Set(
						[
							...(plugin.availableVersions ?? []),
							...(catalogEntry.pinnedCommit ? [catalogEntry.pinnedCommit] : [])
						].filter((version): version is string => Boolean(version))
					)
				]
			: plugin.availableVersions;
		return {
			...plugin,
			availableVersions,
			pinnedCommit: catalogEntry?.pinnedCommit,
			manifestBlobSha: catalogEntry?.manifestBlobSha,
			pinnedTag: catalogEntry?.pinnedTag,
			provenanceByVersion: catalogEntry?.provenanceByVersion
		};
	}

	if (!request.repositoryUrl) {
		throw new Error('A discovered plugin id or GitHub repository URL is required.');
	}

	const candidate = await resolvePluginRepository(request.repositoryUrl, request.packageFile);
	return {
		id: candidate.id,
		name: candidate.name,
		packageFile: candidate.packageFile,
		repositoryUrl: candidate.repositoryUrl,
		availableVersions: candidate.versions.map((version) => version.value),
		pinnedCommit: candidate.pinnedCommit,
		manifestBlobSha: candidate.manifestBlobSha,
		pinnedTag: candidate.pinnedTag,
		provenanceByVersion: candidate.provenanceByVersion
	};
}

function findCatalogEntry(repositoryUrl: string | null | undefined) {
	if (!repositoryUrl) return undefined;
	try {
		const repository = parseGithubRepositoryUrl(repositoryUrl).url;
		return getPluginCatalog().find(
			(entry) => parseGithubRepositoryUrl(entry.repositoryUrl).url === repository
		);
	} catch {
		return undefined;
	}
}

function selectInstalls(
	installs: HoudiniInstall[],
	request: InstallPluginRequest
): HoudiniInstall[] {
	const selectedIds = new Set(request.installIds);
	const selectedInstalls = installs.filter((install) => selectedIds.has(install.id));
	if (selectedInstalls.length !== selectedIds.size) {
		throw new Error('One or more requested Houdini installs were not found.');
	}
	return selectedInstalls;
}

async function writeManagedPackage(
	packagePath: string,
	packageValue: Record<string, unknown>,
	signal?: AbortSignal,
	packageText?: string
): Promise<void> {
	throwIfAborted(signal);
	await writeFile(packagePath, packageText ?? `${JSON.stringify(packageValue, null, 2)}\n`, 'utf8');
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new DOMException('Plugin installation was cancelled.', 'AbortError');
	}
}
