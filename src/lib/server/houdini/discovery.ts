import { parseGithubRepositoryUrl } from '../../plugin-discovery/repository-url.js';
import { diagnose } from '../../houdini/package-diagnostics.js';
import { inspectPackageConfig } from '../../houdini/package-ingester.js';
import { evaluatePackage } from '../../houdini/package-evaluation.js';
import { evaluateEnable } from '../../houdini/activation.js';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expandWindowsShortPaths } from './hconfig-paths.js';
import type {
	HoudiniDiscoveryDiagnostic,
	HoudiniDiscoveryResponse,
	HoudiniDiscoveryStage,
	HoudiniInstall,
	HoudiniPlatform,
	HoudiniScanRequest,
	HoudiniScanStage,
	KnownIssueKind,
	PackageLoadState,
	InstallHealth,
	PackageOrigin,
	PackagePathAliasConflict,
	PackagePathAliasLocationIssue,
	PluginRecord,
	PluginSource,
	PluginVersionSource
} from '../../houdini/types.js';
import { packageConfigIssueKinds, packageConfigIssueMessages } from '../../houdini/known-issues.js';
import {
	findPathAliasConflict,
	findPathAliasLocationIssue
} from '../../houdini/package-config-fixes.js';
import { houdiniPredefinedVariableNames } from '../../houdini/predefined-variables.js';

export { findPathAliasConflict } from '../../houdini/package-config-fixes.js';

const execFileAsync = promisify(execFile);
const isWindows = process.platform === 'win32';
const pathDelimiter = isWindows ? ';' : ':';
const hconfigName = isWindows ? 'hconfig.exe' : 'hconfig';

// Known environment variable names used by the Houdini configuration system.
// There is no need to add variables here that are already automatically extracted from hconfig output.
export const hconfigKnownVariableNames = houdiniPredefinedVariableNames;

type PackageConfig = {
	editorIssues?: string[];
	signature?: string;
	loadState?: PackageLoadState;
	effectivePaths?: string[];
	plugin: PluginRecord;
	enabled: boolean;
	conditional?: boolean;
	undetermined?: boolean;
	valid: boolean;
	packagePath: string;
	origin: PackageOrigin;
	paths: string[];
	existingPaths: string[];
	missingPaths: string[];
	stalePaths: string[];
	hpmMetadataStale?: boolean;
	hpmMetadataSource?: 'git' | 'hpm' | 'unknown';
	hpmMetadataInvalid?: boolean;
	hpmMetadataIssues?: string[];
	resolvedVersion?: string | null;
	resolvedCommit?: string | null;
	payloadPath?: string | null;
	usesLegacyPath: boolean;
	pathAliasConflict: PackagePathAliasConflict | null;
	pathAliasLocationIssue: PackagePathAliasLocationIssue | null;
	undefinedVariableReferences: string[];
	issueKinds: KnownIssueKind[];
	sources: PluginSource[];
	error?: string;
};

type ScannedInstall = {
	install: HoudiniInstall;
	packages: Map<string, PackageConfig>;
};

type ScanInstallOptions = {
	skipPackages?: boolean;
};

type PackageScanOptions = {
	previous?: Map<string, PackageConfig>;
	log?: string;
	logCapturedAt?: string;
	pluginIds?: Set<string>;
	syncRemoteGit?: boolean;
	hconfigVariableNames?: readonly string[];
};

type DiscoveryCache = {
	scannedInstalls: ScannedInstall[];
	diagnostics: HoudiniDiscoveryDiagnostic[];
	scannedAt: string;
	stageScannedAt: Record<HoudiniDiscoveryStage, string | null>;
	gitSyncedAt: string | null;
	gitSyncedPluginIds: string[];
	gitSyncedAtByPluginId: Record<string, string>;
	persistedAt: string | null;
};

type PersistedDiscoverySnapshot = {
	version: 1;
	savedAt: string;
	cache: {
		scannedInstalls: Array<{
			install: HoudiniInstall;
			packages: Array<[string, PackageConfig]>;
		}>;
		diagnostics: HoudiniDiscoveryDiagnostic[];
		scannedAt: string;
		stageScannedAt: Record<HoudiniDiscoveryStage, string | null>;
		gitSyncedAt: string | null;
		gitSyncedPluginIds: string[];
		gitSyncedAtByPluginId: Record<string, string>;
	};
};

type InstallIdentity = {
	version: string;
	build: string;
};

let discoveryCache: DiscoveryCache | null = null;
const validScanStages = new Set<HoudiniScanStage>(['all', 'installs', 'plugins', 'git']);

export type GitMetadata = {
	checkoutRoot?: string;
	ref: string;
	tag: string | null;
	branch: string | null;
	commit: string;
	author: string | null;
	repositoryUrl: string | null;
	license: string | null;
	availableVersions: string[];
	availableVersionDates?: Record<string, string>;
};

function commitsMatch(left: string, right: string): boolean {
	const normalizedLeft = left.trim().toLowerCase();
	const normalizedRight = right.trim().toLowerCase();
	return Boolean(
		normalizedLeft &&
		normalizedRight &&
		(normalizedLeft === normalizedRight ||
			(normalizedRight.length < normalizedLeft.length &&
				normalizedLeft.startsWith(normalizedRight)) ||
			(normalizedLeft.length < normalizedRight.length &&
				normalizedRight.startsWith(normalizedLeft)))
	);
}

const standardHpmMetadataKeys = new Set([
	'managed',
	'repository',
	'version',
	'resolvedCommit',
	'resolvedPath'
]);

export function inspectHpmMetadataStructure(value: unknown): {
	valid: boolean;
	issues: string[];
} {
	if (value === undefined) return { valid: true, issues: [] };
	if (!isRecord(value)) {
		return {
			valid: false,
			issues: ['HPM metadata must be a JSON object.']
		};
	}

	const issues: string[] = [];
	if (value.managed !== true) issues.push('HPM metadata must set managed=true.');
	if (typeof value.repository !== 'string' || !value.repository.trim())
		issues.push('HPM metadata must include a repository URL.');
	if (typeof value.version !== 'string' || !value.version.trim())
		issues.push('HPM metadata must include a version.');
	if (typeof value.resolvedCommit !== 'string' || !/^[0-9a-f]{7,64}$/i.test(value.resolvedCommit))
		issues.push('HPM metadata must include a resolvedCommit.');
	if (typeof value.resolvedPath !== 'string' || !value.resolvedPath.trim())
		issues.push('HPM metadata must include a resolvedPath.');

	const unexpectedKeys = Object.keys(value).filter((key) => !standardHpmMetadataKeys.has(key));
	if (unexpectedKeys.length) {
		issues.push(
			`HPM metadata contains non-standard key${unexpectedKeys.length === 1 ? '' : 's'}: ${unexpectedKeys.join(', ')}.`
		);
	}

	return { valid: issues.length === 0, issues };
}

export function reconcileHpmMetadata(
	hpmMetadata: Record<string, unknown> | null,
	git: GitMetadata | null
): {
	resolvedCommit: string | null;
	resolvedVersion: string | null;
	source: 'git' | 'hpm' | 'unknown';
	stale: boolean;
} {
	const hpmResolvedCommit =
		typeof hpmMetadata?.resolvedCommit === 'string' && hpmMetadata.resolvedCommit.trim()
			? hpmMetadata.resolvedCommit.trim()
			: typeof hpmMetadata?.commit === 'string' && hpmMetadata.commit.trim()
				? hpmMetadata.commit.trim()
				: null;
	const hpmVersion =
		typeof hpmMetadata?.version === 'string' && hpmMetadata.version.trim()
			? hpmMetadata.version.trim()
			: null;
	const liveCommit = git?.commit?.trim() || null;
	const liveVersion =
		(git?.ref && git.ref !== 'git' ? git.ref : null) ??
		(git?.tag && git.tag !== 'git' ? git.tag : null) ??
		hpmVersion ??
		null;
	const stale = Boolean(
		hpmMetadata &&
		((hpmResolvedCommit && liveCommit && !commitsMatch(hpmResolvedCommit, liveCommit)) ||
			(hpmVersion &&
				liveVersion &&
				hpmVersion !== liveVersion &&
				!liveVersion.startsWith(hpmVersion)))
	);
	return {
		resolvedCommit: liveCommit ?? hpmResolvedCommit,
		resolvedVersion: liveVersion,
		source: liveCommit ? 'git' : hpmMetadata ? 'hpm' : 'unknown',
		stale
	};
}

export function parseHconfigOutput(output: string): Record<string, string> {
	const variables: Record<string, string> = {};
	for (const line of output.split(/\r?\n/)) {
		const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:=\s*(.*?)\s*$/);
		if (!match) continue;

		let value = match[2].trim();
		if (
			(value.startsWith("'") && value.endsWith("'")) ||
			(value.startsWith('"') && value.endsWith('"'))
		) {
			value = value.slice(1, -1);
		}

		if (value === '<not defined>') continue;
		variables[match[1]] = value.replaceAll('\\\\', '\\');
	}

	return variables;
}

export function parseHconfigVariableNames(output: string): string[] {
	const names = new Set<string>();

	for (const line of output.split(/\r?\n/)) {
		const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:=/);
		if (match) names.add(match[1]);
	}

	return [...names];
}

export function parseInstallIdentity(root: string): InstallIdentity {
	const match = path.basename(root).match(/(?:houdini|hfs)[\s._-]*(\d+\.\d+)(?:[\s._-]?(\d+))?/i);

	return {
		version: match?.[1] ?? 'Unknown',
		build: match?.[2] ?? 'Unknown'
	};
}

export async function discoverHoudiniWorkspace(): Promise<HoudiniDiscoveryResponse> {
	return scanHoudiniWorkspace({ stage: 'all' });
}

export async function loadHoudiniDiscoverySnapshot(): Promise<HoudiniDiscoveryResponse | null> {
	if (!discoveryCache?.persistedAt) {
		discoveryCache = await readPersistedDiscoveryCache();
	}

	if (!discoveryCache?.persistedAt) return null;

	return buildDiscoveryResponse(discoveryCache, 'saved');
}

function installVariables(install: HoudiniInstall) {
	return {
		...install.variables,
		houdini_version: install.version + '.' + install.build,
		houdini_os: install.platform?.toLowerCase() || 'windows'
	};
}

function editorIssues(
	text: string,
	file: string,
	environment: Record<string, string>,
	names: string[]
) {
	const variables = {
		...environment,
		HOUDINI_PACKAGE_PATH: path.dirname(file).replaceAll('\\', '/')
	};
	const inspection = inspectPackageConfig(text);
	const config = inspection.config ?? {};
	return diagnose(
		text,
		inspection,
		evaluatePackage(config, variables),
		evaluateEnable(config.enable, variables),
		variables,
		names
	);
}

function configSignature(text: string) {
	return createHash('sha256').update(text).digest('hex');
}

// Only the boolean enable flag changed. Preserve Git data, diagnostics and other files.
export async function recordPackageToggle(
	installId: string,
	file: string,
	enabled: boolean,
	text: string
) {
	const base = await ensureDiscoveryCache();
	const id = sourcePathKey(file);
	const scans = base.scannedInstalls.map((row) => {
		const before = row.packages.get(id);
		if (row.install.id !== installId || !before) return row;
		const packages = new Map(row.packages);
		packages.set(id, {
			...before,
			editorIssues: editorIssues(
				text,
				file,
				installVariables(row.install),
				row.install.packageFiles ?? []
			),
			loadState: undefined,
			effectivePaths: undefined,
			enabled,
			undetermined: false,
			signature: configSignature(text)
		});
		return { ...row, packages };
	});
	return cacheAndBuild(
		scans,
		base.scannedAt,
		base.diagnostics,
		base.gitSyncedAt,
		base.gitSyncedPluginIds,
		base.gitSyncedAtByPluginId,
		base.stageScannedAt
	);
}

export async function clearHoudiniDiscoveryCache() {
	discoveryCache = null;
	await rm(discoverySnapshotPath(), { force: true });
}

export async function scanHoudiniWorkspace(
	request: HoudiniScanRequest
): Promise<HoudiniDiscoveryResponse> {
	validateScanRequest(request);

	if (request.stage === 'all') {
		const discovered = await discoverInstallScans();
		const withPlugins = await discoverPluginsForInstalls(
			discovered.scannedInstalls,
			undefined,
			false
		);
		const pluginsScannedAt = new Date().toISOString();
		const withGit = await discoverPluginsForInstalls(withPlugins, undefined, true);
		const gitSyncedAt = new Date().toISOString();
		const gitSyncedPluginIds = collectGitPluginIds(withGit);
		return cacheAndBuild(
			withGit,
			discovered.scannedAt,
			discovered.diagnostics,
			gitSyncedAt,
			gitSyncedPluginIds,
			updateGitSyncTimes(discovered.gitSyncedAtByPluginId, gitSyncedPluginIds, gitSyncedAt),
			{
				installs: discovered.scannedAt,
				plugins: pluginsScannedAt,
				git: gitSyncedAt
			}
		);
	}

	if (request.stage === 'installs') {
		const discovered = await discoverInstallScans();
		// Refresh package paths and per-file load evidence with the new hconfig run.
		const scannedInstalls = await discoverPluginsForInstalls(
			discovered.scannedInstalls,
			undefined,
			false
		);
		return cacheAndBuild(
			scannedInstalls,
			discovered.scannedAt,
			discovered.diagnostics,
			discovered.gitSyncedAt,
			discovered.gitSyncedPluginIds,
			discovered.gitSyncedAtByPluginId,
			{
				...discovered.stageScannedAt,
				installs: discovered.scannedAt,
				plugins: new Date().toISOString()
			}
		);
	}

	const base = await ensureDiscoveryCache();
	const pluginIds = normalizePluginIds(request.pluginIds);
	const scannedInstalls = await discoverPluginsForInstalls(
		base.scannedInstalls,
		pluginIds,
		request.stage === 'git'
	);
	const stageScannedAt = new Date().toISOString();
	const gitSyncedPluginIds =
		request.stage === 'git'
			? collectGitPluginIds(scannedInstalls, pluginIds)
			: base.gitSyncedPluginIds;
	const gitSyncedAt =
		request.stage === 'git' && gitSyncedPluginIds.length
			? new Date().toISOString()
			: base.gitSyncedAt;
	return cacheAndBuild(
		scannedInstalls,
		base.scannedAt,
		base.diagnostics,
		gitSyncedAt,
		gitSyncedPluginIds,
		request.stage === 'git'
			? updateGitSyncTimes(
					base.gitSyncedAtByPluginId,
					gitSyncedPluginIds,
					gitSyncedAt ?? new Date().toISOString()
				)
			: base.gitSyncedAtByPluginId,
		{
			...base.stageScannedAt,
			[request.stage]: stageScannedAt
		}
	);
}

function validateScanRequest(request: HoudiniScanRequest): void {
	if (!request || typeof request !== 'object' || !validScanStages.has(request.stage)) {
		throw new Error('Invalid Houdini scan stage. Expected all, installs, plugins, or git.');
	}

	if (
		request.pluginIds !== undefined &&
		(!Array.isArray(request.pluginIds) ||
			request.pluginIds.some((pluginId) => typeof pluginId !== 'string'))
	) {
		throw new Error('Houdini scan pluginIds must be an array of strings.');
	}
}

async function discoverInstallScans(): Promise<DiscoveryCache> {
	const scannedAt = new Date().toISOString();
	const roots = await findHoudiniRoots();
	const diagnostics: HoudiniDiscoveryDiagnostic[] = [];

	if (!roots.length) {
		diagnostics.push({
			severity: 'warning',
			message: 'No Houdini installation with a usable hconfig executable was found.'
		});
	}

	const scannedInstalls = await Promise.all(
		roots.map(async (root) => {
			try {
				return await scanInstall(root, scannedAt, new Map(), { skipPackages: true });
			} catch (error) {
				const identity = parseInstallIdentity(root);
				const installId = makeInstallId(root, identity);
				const message = error instanceof Error ? error.message : String(error);

				diagnostics.push({ severity: 'error', installId, message });
				return {
					install: makeFailedInstall(root, identity, installId, message, scannedAt),
					packages: new Map<string, PackageConfig>()
				};
			}
		})
	);

	return {
		scannedInstalls,
		scannedAt,
		diagnostics,
		stageScannedAt: {
			...emptyStageScannedAt(),
			...(discoveryCache?.stageScannedAt ?? {})
		},
		gitSyncedAt: discoveryCache?.gitSyncedAt ?? null,
		gitSyncedPluginIds: discoveryCache?.gitSyncedPluginIds ?? [],
		gitSyncedAtByPluginId: discoveryCache?.gitSyncedAtByPluginId ?? {},
		persistedAt: discoveryCache?.persistedAt ?? null
	};
}

async function ensureDiscoveryCache(): Promise<DiscoveryCache> {
	if (discoveryCache) return discoveryCache;

	const persisted = await readPersistedDiscoveryCache();
	if (persisted) {
		discoveryCache = persisted;
		return persisted;
	}

	const discovered = await discoverInstallScans();
	discoveryCache = discovered;
	return discovered;
}

async function discoverPluginsForInstalls(
	scannedInstalls: ScannedInstall[],
	pluginIds: Set<string> | undefined,
	syncRemoteGit: boolean
): Promise<ScannedInstall[]> {
	const gitCache = new Map<string, Promise<GitMetadata | null>>();

	return Promise.all(
		scannedInstalls.map(async (scanned) => {
			const discoveredPackages = await readPackageConfigs(
				scanned.install.packageRoots.map(({ path: directory, origin }) => ({ directory, origin })),
				scanned.install.version,
				installVariables(scanned.install),
				gitCache,
				{
					pluginIds,
					previous: pluginIds ? scanned.packages : undefined,
					syncRemoteGit,
					log: scanned.install.hconfigExpandedOutput || scanned.install.hconfigOutput,
					logCapturedAt: scanned.install.hconfigOutputCapturedAt ?? scanned.install.scannedAt
				}
			);
			const packages = pluginIds
				? replaceSelectedPackages(scanned.packages, discoveredPackages, pluginIds)
				: discoveredPackages;

			return {
				install: updateInstallPackageData(scanned.install, packages),
				packages
			};
		})
	);
}

function replaceSelectedPackages(
	existing: Map<string, PackageConfig>,
	discovered: Map<string, PackageConfig>,
	pluginIds: Set<string>
): Map<string, PackageConfig> {
	const packages = new Map(existing);
	for (const [key, config] of packages) if (pluginIds.has(config.plugin.id)) packages.delete(key);
	for (const [pluginId, packageConfig] of discovered) packages.set(pluginId, packageConfig);
	return packages;
}

function updateInstallPackageData(
	install: HoudiniInstall,
	packages: Map<string, PackageConfig>
): HoudiniInstall {
	const hasInvalidPackage = [...packages.values()].some((packageConfig) => !packageConfig.valid);
	const hasMissingPackagePath = [...packages.values()].some(
		(packageConfig) =>
			packageConfig.missingPaths.length ||
			(!packageConfig.existingPaths.length && packageConfig.stalePaths.length)
	);
	const diagnostics = install.diagnostics.filter(
		(diagnostic) =>
			diagnostic !== 'One or more package JSON files could not be parsed.' &&
			diagnostic !== 'One or more package JSON files point to missing plugin paths.'
	);
	if (hasInvalidPackage) diagnostics.push('One or more package JSON files could not be parsed.');
	if (hasMissingPackagePath) {
		diagnostics.push('One or more package JSON files point to missing plugin paths.');
	}

	return {
		...install,
		packageCount: packages.size,
		packageFiles: [...packages.values()].map((packageConfig) => packageConfig.plugin.packageFile),
		health:
			install.health === 'error' || hasInvalidPackage || hasMissingPackagePath
				? install.health === 'error'
					? 'error'
					: 'warning'
				: 'ready',
		diagnostics
	};
}

async function cacheAndBuild(
	scannedInstalls: ScannedInstall[],
	scannedAt: string,
	diagnostics: HoudiniDiscoveryDiagnostic[],
	gitSyncedAt: string | null,
	gitSyncedPluginIds: string[],
	gitSyncedAtByPluginId: Record<string, string>,
	stageScannedAt: Record<HoudiniDiscoveryStage, string | null>
): Promise<HoudiniDiscoveryResponse> {
	const nextCache: DiscoveryCache = {
		scannedInstalls,
		scannedAt,
		diagnostics,
		stageScannedAt,
		gitSyncedAt,
		gitSyncedPluginIds,
		gitSyncedAtByPluginId,
		persistedAt: null
	};
	discoveryCache = nextCache;
	const persistedAt = await persistDiscoveryCache(nextCache);
	discoveryCache = { ...nextCache, persistedAt };
	return buildDiscoveryResponse(discoveryCache, 'live');
}

function emptyStageScannedAt(): Record<HoudiniDiscoveryStage, string | null> {
	return { installs: null, plugins: null, git: null };
}

async function persistDiscoveryCache(cache: DiscoveryCache): Promise<string> {
	const savedAt = new Date().toISOString();
	const snapshot: PersistedDiscoverySnapshot = {
		version: 1,
		savedAt,
		cache: {
			scannedInstalls: cache.scannedInstalls.map(({ install, packages }) => ({
				install,
				packages: [...packages.entries()]
			})),
			diagnostics: cache.diagnostics,
			scannedAt: cache.scannedAt,
			stageScannedAt: cache.stageScannedAt,
			gitSyncedAt: cache.gitSyncedAt,
			gitSyncedPluginIds: cache.gitSyncedPluginIds,
			gitSyncedAtByPluginId: cache.gitSyncedAtByPluginId
		}
	};
	const snapshotPath = discoverySnapshotPath();
	const temporaryPath = `${snapshotPath}.${process.pid}.${randomUUID()}.tmp`;

	await mkdir(path.dirname(snapshotPath), { recursive: true });
	try {
		await writeFile(temporaryPath, `${JSON.stringify(snapshot)}\n`, 'utf8');
		await rename(temporaryPath, snapshotPath);
	} catch (error) {
		await rm(temporaryPath, { force: true }).catch(() => undefined);
		throw new Error(
			`Could not persist Houdini discovery snapshot: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error }
		);
	}

	return savedAt;
}

async function readPersistedDiscoveryCache(): Promise<DiscoveryCache | null> {
	let value: unknown;
	try {
		value = JSON.parse(await readFile(discoverySnapshotPath(), 'utf8')) as unknown;
	} catch {
		return null;
	}

	const cache = deserializeDiscoveryCache(value);
	// Upgrade older snapshots only when the on-disk file still matches the scan.
	for (const { install, packages } of cache?.scannedInstalls ?? []) {
		for (const pkg of packages.values()) {
			if (pkg.editorIssues || !pkg.signature) continue;
			const text = await readFile(pkg.packagePath, 'utf8').catch(() => undefined);
			if (text !== undefined && configSignature(text) === pkg.signature)
				pkg.editorIssues = editorIssues(
					text,
					pkg.packagePath,
					installVariables(install),
					install.packageFiles ?? []
				);
		}
	}
	return cache;
}

function deserializeDiscoveryCache(value: unknown): DiscoveryCache | null {
	if (!isRecord(value) || value.version !== 1 || typeof value.savedAt !== 'string') return null;
	if (!isRecord(value.cache) || !Array.isArray(value.cache.scannedInstalls)) return null;
	if (
		typeof value.cache.scannedAt !== 'string' ||
		!Array.isArray(value.cache.diagnostics) ||
		!Array.isArray(value.cache.gitSyncedPluginIds) ||
		!isRecord(value.cache.gitSyncedAtByPluginId)
	) {
		return null;
	}

	const scannedInstalls: ScannedInstall[] = [];
	for (const scanned of value.cache.scannedInstalls) {
		if (!isRecord(scanned) || !isRecord(scanned.install) || !Array.isArray(scanned.packages)) {
			return null;
		}

		const packages = new Map<string, PackageConfig>();
		for (const entry of scanned.packages) {
			if (
				!Array.isArray(entry) ||
				entry.length !== 2 ||
				typeof entry[0] !== 'string' ||
				!isRecord(entry[1])
			) {
				return null;
			}
			// Older snapshots collapse files into a single entry per plugin.
			if (
				typeof entry[1].packagePath !== 'string' ||
				entry[0] !== sourcePathKey(entry[1].packagePath)
			)
				return null;
			packages.set(entry[0], entry[1] as unknown as PackageConfig);
		}

		scannedInstalls.push({
			install: scanned.install as unknown as HoudiniInstall,
			packages
		});
	}

	return {
		scannedInstalls,
		diagnostics: value.cache.diagnostics as HoudiniDiscoveryDiagnostic[],
		scannedAt: value.cache.scannedAt,
		stageScannedAt: readStageScannedAt(value.cache.stageScannedAt, value.cache.scannedAt),
		gitSyncedAt: typeof value.cache.gitSyncedAt === 'string' ? value.cache.gitSyncedAt : null,
		gitSyncedPluginIds: value.cache.gitSyncedPluginIds.filter(
			(pluginId): pluginId is string => typeof pluginId === 'string'
		),
		gitSyncedAtByPluginId: Object.fromEntries(
			Object.entries(value.cache.gitSyncedAtByPluginId).filter(
				(entry): entry is [string, string] => typeof entry[1] === 'string'
			)
		),
		persistedAt: value.savedAt
	};
}

function readStageScannedAt(
	value: unknown,
	legacyScannedAt: string
): Record<HoudiniDiscoveryStage, string | null> {
	if (!isRecord(value)) {
		return { installs: legacyScannedAt, plugins: null, git: null };
	}

	return {
		installs: typeof value.installs === 'string' ? value.installs : legacyScannedAt,
		plugins: typeof value.plugins === 'string' ? value.plugins : null,
		git: typeof value.git === 'string' ? value.git : null
	};
}

export function discoverySnapshotPath(): string {
	const configuredPath = process.env.HPM_DISCOVERY_SNAPSHOT_PATH?.trim();
	if (configuredPath) return path.resolve(configuredPath);

	const dataDirectory = isWindows
		? (process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'))
		: process.platform === 'darwin'
			? path.join(os.homedir(), 'Library', 'Application Support')
			: (process.env.XDG_STATE_HOME ?? path.join(os.homedir(), '.local', 'state'));
	return path.join(dataDirectory, 'HoudiniPackageManager', 'discovery-snapshot.json');
}

function updateGitSyncTimes(
	existing: Record<string, string>,
	pluginIds: string[],
	syncedAt: string
): Record<string, string> {
	const updated = { ...existing };
	for (const pluginId of pluginIds) updated[pluginId] = syncedAt;
	return updated;
}

function collectGitPluginIds(
	scannedInstalls: ScannedInstall[],
	requestedPluginIds?: Set<string>
): string[] {
	const pluginIds = new Set<string>();

	for (const scanned of scannedInstalls) {
		for (const packageConfig of scanned.packages.values()) {
			if (
				packageConfig.plugin.repositoryUrl &&
				(!requestedPluginIds || requestedPluginIds.has(packageConfig.plugin.id))
			) {
				pluginIds.add(packageConfig.plugin.id);
			}
		}
	}

	return [...pluginIds].sort();
}

function normalizePluginIds(pluginIds: string[] | undefined): Set<string> | undefined {
	if (!pluginIds?.length) return undefined;
	return new Set(pluginIds.filter((pluginId) => typeof pluginId === 'string' && pluginId.trim()));
}

export function buildDiscoveryResponse(
	cache: DiscoveryCache,
	source: 'live' | 'saved'
): HoudiniDiscoveryResponse {
	const {
		scannedInstalls,
		scannedAt,
		gitSyncedAt,
		gitSyncedPluginIds,
		gitSyncedAtByPluginId,
		diagnostics
	} = cache;
	const pluginsById = new Map<string, PluginRecord>();
	for (const scanned of scannedInstalls) {
		for (const packageConfig of scanned.packages.values()) {
			const existing = pluginsById.get(packageConfig.plugin.id);
			pluginsById.set(
				packageConfig.plugin.id,
				existing ? mergePluginRecords(existing, packageConfig.plugin) : packageConfig.plugin
			);
		}
	}

	const installs = scannedInstalls.map(({ install }) => install).sort(compareInstalls);
	const plugins = [...pluginsById.values()]
		.map((plugin) => ({
			...plugin,
			gitSyncedAt: plugin.repositoryUrl ? (gitSyncedAtByPluginId[plugin.id] ?? null) : null
		}))
		.sort((left, right) => left.name.localeCompare(right.name));
	const packagesByInstall = new Map(
		scannedInstalls.map(({ install, packages }) => [install.id, packages])
	);

	const targets = plugins.flatMap((plugin) =>
		installs.flatMap((install) => {
			const configs = [...(packagesByInstall.get(install.id)?.values() ?? [])].filter(
				(c) => c.plugin.id === plugin.id
			);
			const overlap =
				new Set(
					configs
						.filter((c) => c.enabled && !c.undetermined)
						.map((c) => c.resolvedCommit ?? c.payloadPath ?? c.resolvedVersion)
						.filter(Boolean)
				).size > 1;
			return (configs.length ? configs : [undefined]).map((packageConfig) => {
				const resolvedStatus = resolvePackageTargetStatus(packageConfig);
				const status =
					(packageConfig?.undetermined ||
						overlap ||
						packageConfig?.hpmMetadataStale ||
						packageConfig?.hpmMetadataInvalid) &&
					resolvedStatus === 'enabled'
						? 'warning'
						: resolvedStatus;
				const issues = [
					...(packageConfig ? packageConfigIssueMessages(packageConfig) : []),
					...(packageConfig?.editorIssues ?? []),
					...(overlap
						? ['Multiple versions are active on this build. Resolve the conflict in Configure.']
						: []),
					...(packageConfig?.undetermined
						? ['Houdini activation could not be determined. Review the package conditions.']
						: []),
					...(packageConfig?.hpmMetadataInvalid
						? [
								...((packageConfig.hpmMetadataIssues?.length
									? packageConfig.hpmMetadataIssues
									: ['HPM metadata is not in the standard structure.']) as string[])
							]
						: []),
					...(packageConfig?.hpmMetadataStale
						? [
								'Legacy HPM metadata differs from Git. Check the source path in Configure and remove the outdated metadata.'
							]
						: [])
				];
				const issueKinds = [
					...(packageConfig?.issueKinds ?? []),
					...(packageConfig?.hpmMetadataStale ? ['stale-hpm-metadata' as const] : []),
					...(packageConfig?.hpmMetadataInvalid ? ['invalid-hpm-metadata' as const] : [])
				];

				return {
					pluginId: plugin.id,
					installId: install.id,
					status,
					enabled: packageConfig?.undetermined ? undefined : packageConfig?.enabled,
					conditional: packageConfig?.conditional,
					artifactVersion:
						!packageConfig ||
						(packageConfig.missingPaths.length && !packageConfig.existingPaths.length) ||
						packageConfig.plugin.version === 'Unversioned'
							? null
							: (packageConfig.resolvedVersion ?? packageConfig.plugin.version),
					resolvedVersion: packageConfig?.resolvedVersion ?? null,
					resolvedCommit: packageConfig?.resolvedCommit ?? null,
					payloadPath: packageConfig?.payloadPath ?? null,
					hpmMetadataStale: packageConfig?.hpmMetadataStale ?? false,
					hpmMetadataSource: packageConfig?.hpmMetadataSource ?? 'unknown',
					hpmMetadataInvalid: packageConfig?.hpmMetadataInvalid ?? false,
					packageFile: packageConfig?.plugin.packageFile ?? plugin.packageFile,
					packagePath: packageConfig?.packagePath ?? null,
					sourcePaths: packageConfig?.paths ?? [],
					loadState: packageConfig?.loadState,
					effectivePaths: packageConfig?.effectivePaths,
					usesLegacyPath: packageConfig?.usesLegacyPath ?? false,
					pathAliasConflict: packageConfig?.pathAliasConflict ?? undefined,
					pathAliasLocationIssue: packageConfig?.pathAliasLocationIssue ?? undefined,
					undefinedVariableReferences: packageConfig?.undefinedVariableReferences ?? [],
					issueKinds,
					stalePaths: packageConfig?.stalePaths ?? [],
					missingPaths: packageConfig?.missingPaths ?? [],
					origin: packageConfig?.origin ?? null,
					issues: [...new Set(issues)],
					note: packageConfig
						? (issues[0] ??
							(packageConfig.enabled
								? 'The package is enabled for this build.'
								: 'The package is disabled for this build.'))
						: 'No package config with this name was found for this Houdini install.'
				};
			});
		})
	);

	return {
		installs,
		plugins,
		targets,
		scannedAt,
		stageScannedAt: cache.stageScannedAt,
		gitSyncedAt,
		gitSyncedPluginIds,
		persistedAt: cache.persistedAt,
		source,
		diagnostics
	};
}

async function findHoudiniRoots(): Promise<string[]> {
	const roots = new Map<string, string>();
	const addRoot = async (candidate: string) => {
		const hconfig = path.join(candidate, 'bin', hconfigName);
		if (!(await fileExists(hconfig))) return;

		const normalized = path.normalize(candidate);
		roots.set(normalized.toLowerCase(), normalized);
	};

	for (const value of [process.env.HFS, process.env.HFS_ROOT]) {
		if (value) await addRoot(value);
	}

	for (const directory of (process.env.PATH ?? '').split(pathDelimiter)) {
		if (!directory) continue;
		const hconfig = path.join(directory, hconfigName);
		if (await fileExists(hconfig)) await addRoot(path.dirname(path.dirname(hconfig)));
	}

	const parents = isWindows
		? [
				process.env.ProgramFiles,
				process.env['ProgramFiles(x86)'],
				'C:\\Program Files',
				'C:\\Program Files (x86)'
			]
				.filter((value): value is string => Boolean(value))
				.map((value) => path.join(value, 'Side Effects Software'))
		: ['/opt', '/usr/local', path.join(os.homedir(), 'houdini')];

	for (const parent of parents) {
		for (const entry of await directoryEntries(parent)) {
			if (!entry.isDirectory()) continue;
			if (!/(?:houdini|hfs)[\s._-]*\d+\.\d+/i.test(entry.name)) continue;
			await addRoot(path.join(parent, entry.name));
		}
	}

	return [...roots.values()];
}

async function scanInstall(
	root: string,
	scannedAt: string,
	gitCache: Map<string, Promise<GitMetadata | null>>,
	options: ScanInstallOptions = {}
): Promise<ScannedInstall> {
	const identity = parseInstallIdentity(root);
	const installId = makeInstallId(root, identity);
	const hconfig = path.join(root, 'bin', hconfigName);
	const diagnostics: string[] = [];
	let variables: Record<string, string>;
	let hconfigVariableNames: string[];
	let hconfigOutput: string;
	let hconfigExpandedOutput: string | undefined;
	let health: InstallHealth = 'ready';

	try {
		const environment: NodeJS.ProcessEnv = {
			...process.env,
			HFS: root,
			HOUDINI_PACKAGE_VERBOSE: '1'
		};
		delete environment.EDITOR;
		const result = await execFileAsync(hconfig, [], {
			cwd: root,
			env: environment,
			encoding: 'utf8',
			maxBuffer: 1024 * 1024,
			timeout: 30000,
			windowsHide: true
		});
		hconfigOutput = [result.stdout, result.stderr].filter(Boolean).join('\n');
		hconfigExpandedOutput =
			process.platform === 'win32' ? await expandWindowsShortPaths(hconfigOutput) : undefined;
		variables = parseHconfigOutput(result.stdout);
		hconfigVariableNames = parseHconfigVariableNames(result.stdout);
		if (result.stderr.trim()) diagnostics.push(result.stderr.trim());
	} catch (error) {
		const commandError = error as Error & { stderr?: string; stdout?: string };
		const output = commandError.stdout ?? '';
		hconfigOutput =
			[output, commandError.stderr].filter(Boolean).join('\n') || commandError.message;
		hconfigExpandedOutput =
			process.platform === 'win32' ? await expandWindowsShortPaths(hconfigOutput) : undefined;
		variables = parseHconfigOutput(output);
		hconfigVariableNames = parseHconfigVariableNames(output);
		diagnostics.push(commandError.stderr?.trim() || commandError.message);
		health = 'error';
	}

	const userPreferences =
		variables.HOUDINI_USER_PREF_DIR ?? path.join(os.homedir(), `houdini${identity.version}`);
	const packageDirectories = packageRoots(root, userPreferences, identity.version, {
		...variables,
		HSITE: variables.HSITE ?? process.env.HSITE ?? '',
		HOUDINI_PACKAGE_DIR: variables.HOUDINI_PACKAGE_DIR ?? process.env.HOUDINI_PACKAGE_DIR ?? ''
	});
	for (const match of (hconfigExpandedOutput || hconfigOutput || '').matchAll(
		/^Loading: (.+\.json)\s*$/gim
	)) {
		const directory = path.dirname(path.normalize(match[1].trim()));
		if (
			path.isAbsolute(directory) &&
			!packageDirectories.some((r) => sourcePathKey(r.directory) === sourcePathKey(directory))
		)
			packageDirectories.push({ directory, origin: 'unknown' });
	}
	const packages = options.skipPackages
		? new Map<string, PackageConfig>()
		: await readPackageConfigs(
				packageDirectories,
				identity.version,
				{
					...variables,
					houdini_version: identity.version + '.' + identity.build,
					houdini_os: platformFromValue(variables.HOUDINI_OS).toLowerCase()
				},
				gitCache,
				{
					hconfigVariableNames: [...hconfigVariableNames, ...hconfigKnownVariableNames]
				}
			);
	if (packages.size && [...packages.values()].some((packageConfig) => !packageConfig.valid)) {
		health = health === 'error' ? health : 'warning';
		diagnostics.push('One or more package JSON files could not be parsed.');
	}
	if (
		packages.size &&
		[...packages.values()].some((packageConfig) => packageConfig.missingPaths.length)
	) {
		health = health === 'error' ? health : 'warning';
		diagnostics.push('One or more package JSON files point to missing plugin paths.');
	}

	const install: HoudiniInstall = {
		id: installId,
		label: `Houdini ${identity.version}`,
		version: identity.version,
		build: identity.build,
		platform: platformFromValue(variables.HOUDINI_OS),
		architecture: process.arch === 'x64' ? 'x86_64' : process.arch,
		role: 'Detected by hconfig',
		hfs: root,
		hconfig,
		userPreferences,
		packageDirectory: path.join(userPreferences, 'packages'),
		packageRoots: packageDirectories.map(({ directory, origin }) => ({ path: directory, origin })),
		packageCount: packages.size,
		packageFiles: [...packages.values()].map((packageConfig) => packageConfig.plugin.packageFile),
		houdiniPath: splitHoudiniPath(variables.HOUDINI_PATH, variables),
		variables,
		hconfigOutput,
		hconfigExpandedOutput,
		hconfigOutputCapturedAt: scannedAt,
		health,
		diagnostics,
		scannedAt
	};

	return { install, packages };
}

function packageLoadStates(log: string) {
	const states = new Map<string, PackageLoadState>();
	let section: PackageLoadState | undefined;
	for (const line of log.split(/\r?\n/)) {
		const match = line.trim().match(/^(Loaded|Skipped|Disabled) Packages \(\d+\):$/);
		if (match) {
			section = match[1] as PackageLoadState;
			continue;
		}
		const file = line.trim();
		if (section && path.isAbsolute(file) && /\.json$/i.test(file))
			states.set(sourcePathKey(file), section);
		else if (file) section = undefined;
	}
	return states;
}
function legacyRepository(value: unknown) {
	if (!isRecord(value) || value.managed !== true || typeof value.repository !== 'string') return;
	try {
		return parseGithubRepositoryUrl(String(value.repository)).url;
	} catch {
		return;
	}
}
export async function readPackageConfigs(
	packageDirectories: Array<{ directory: string; origin: PackageOrigin }>,
	version: string,
	variables: Record<string, string>,
	gitCache: Map<string, Promise<GitMetadata | null>>,
	options: PackageScanOptions = {}
): Promise<Map<string, PackageConfig>> {
	const names: string[] = [];
	const texts = new Map<string, string>();
	const states = packageLoadStates(options.log ?? '');
	const nativePaths = new Set(
		['HOUDINI_PATH', 'HOUDINI_OTLSCAN_PATH', 'HOUDINI_TOOLBAR_PATH']
			.flatMap((name) => splitHoudiniPath(variables[name], variables))
			.map(sourcePathKey)
	);
	const packages = new Map<string, PackageConfig>();

	for (const { directory, origin } of packageDirectories) {
		for (const entry of await directoryEntries(directory)) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
			if (
				origin === 'site' &&
				path.basename(directory) === 'sidefx_packages' &&
				!sitePackageApplies(entry.name, version)
			)
				continue;

			names.push(entry.name);
			const packagePath = path.join(directory, entry.name);

			let signature: string | undefined;
			let parsed: Record<string, unknown> | undefined;
			let error: string | undefined;

			try {
				const raw = await readFile(packagePath, 'utf8');
				signature = configSignature(raw);
				const prior = options.previous?.get(sourcePathKey(packagePath));
				if (
					prior?.signature === signature &&
					options.pluginIds &&
					!options.pluginIds.has(prior.plugin.id)
				)
					continue;
				texts.set(packagePath, raw);
				const value: unknown = JSON.parse(raw);
				if (!isRecord(value)) throw new Error('Package JSON root must be an object.');
				parsed = value;
			} catch (caught) {
				error = `Invalid package JSON: ${caught instanceof Error ? caught.message : String(caught)}`;
			}

			const pathAliasLocationIssue = parsed ? findPathAliasLocationIssue(parsed) : null;
			const undefinedVariableReferences = parsed
				? findUndefinedVariableReferences(parsed, variables, options.hconfigVariableNames)
				: [];
			const inspectedSources = await inspectGitSources(
				parsed ? resolvePackagePaths(parsed, variables, directory) : [],
				gitCache,
				options.syncRemoteGit ?? true
			);
			const sourceRecords = inspectedSources.map(({ source }) => source);
			const stalePaths = inspectedSources
				.filter(({ source }) => !source.exists && isManagedHpmPath(source.path, parsed))
				.map(({ source }) => source.path);
			const visibleSources = sourceRecords.filter((source) => !stalePaths.includes(source.path));
			const gitSource = inspectedSources.find(({ metadata }) => metadata);
			const git = gitSource?.metadata ?? null;
			const repo = git?.repositoryUrl ?? (!git ? legacyRepository(parsed?.hpm) : undefined);
			const pluginId = repo ? 'repo:' + repo.toLowerCase() : packageId(entry.name);
			if (options.pluginIds && !options.pluginIds.has(pluginId)) continue;
			const decision = evaluateEnable(parsed?.enable, variables);
			const key = sourcePathKey(packagePath);
			// A plugins-only scan may reuse diagnostics from before the last file edit.
			let log = options.log;
			if (log && options.logCapturedAt) {
				const modified = await stat(packagePath).then(
					(stat) => stat.mtimeMs,
					() => Infinity
				);
				if (!(modified <= Date.parse(options.logCapturedAt))) log = undefined;
			}
			const loadState = log ? states.get(key) : undefined;
			const native = log
				?.split(/\r?\n/)
				.filter(
					(l) =>
						/^(Loading|Processing): /.test(l) &&
						sourcePathKey(l.slice(l.indexOf(': ') + 2).trim()) === key
				);
			const processed = native?.some((l) => l.startsWith('Processing:'));
			const reportedDisabled =
				native?.length &&
				log?.includes('Package ' + path.basename(entry.name, '.json') + ' will be disabled.');
			const enabled = loadState
				? loadState === 'Loaded'
				: reportedDisabled
					? false
					: decision === false
						? false
						: native?.length
							? !!processed
							: decision;
			const paths = visibleSources.map((source) => source.path);
			const existingPaths = visibleSources
				.filter((source) => source.exists)
				.map((source) => source.path);
			const missingPaths = visibleSources
				.filter((source) => !source.exists)
				.map((source) => source.path);
			const versionInfo = resolvePluginVersion(entry.name, git);
			const hpmMetadata = parsed?.hpm && isRecord(parsed.hpm) ? parsed.hpm : null;
			const hpmMetadataStructure = inspectHpmMetadataStructure(
				Object.prototype.hasOwnProperty.call(parsed ?? {}, 'hpm') ? parsed?.hpm : undefined
			);
			const hpmMetadataInvalid =
				Object.prototype.hasOwnProperty.call(parsed ?? {}, 'hpm') && !hpmMetadataStructure.valid;
			const managedVersion =
				typeof hpmMetadata?.version === 'string' && hpmMetadata.version.trim()
					? hpmMetadata.version.trim()
					: null;
			const reconciliation = reconcileHpmMetadata(hpmMetadata, git);
			const resolvedCommit = reconciliation.resolvedCommit;
			const payloadPath =
				git && existingPaths.length
					? path.normalize(gitSource!.source.path)
					: typeof hpmMetadata?.resolvedPath === 'string' && hpmMetadata.resolvedPath.trim()
						? path.normalize(hpmMetadata.resolvedPath)
						: null;
			const resolvedVersion =
				reconciliation.resolvedVersion ??
				managedVersion ??
				(versionInfo.version !== 'Unversioned' ? versionInfo.version : null);
			const hpmMetadataStale = reconciliation.stale;
			const hpmMetadataSource = reconciliation.source;
			const installedVersions = uniqueStrings([
				...(git ? [] : managedVersion ? [managedVersion] : []),
				...sourceRecords
					.filter((source) => source.exists && source.version)
					.map((source) => source.version as string)
			]);
			const availableVersions = uniqueStrings(
				sourceRecords.flatMap((source) => source.availableVersions ?? [])
			);
			const availableVersionDates = Object.assign(
				{},
				...sourceRecords.map((source) => source.availableVersionDates ?? {})
			);
			if (!git && repo) {
				const roots = existingPaths.slice().sort((a, b) => a.length - b.length);
				for (const source of visibleSources) {
					source.checkoutRoot = roots.find((root) => {
						const relative = path.relative(root, source.path);
						return !relative.startsWith('..') && !path.isAbsolute(relative);
					});
					source.version = managedVersion;
					source.versionSource = 'package';
				}
			}
			const packageConfig: PackageConfig = {
				signature,
				loadState,
				effectivePaths:
					loadState === 'Loaded' && nativePaths.size
						? sourceRecords.map((s) => s.path).filter((p) => nativePaths.has(sourcePathKey(p)))
						: undefined,
				plugin: {
					id: pluginId,
					name: repositoryNameFromUrl(repo) ?? formatPackageName(entry.name),
					author: git?.author ?? undefined,
					description: missingPaths.length
						? existingPaths.length
							? `Resolved through ${existingPaths[0]}; missing ${missingPaths[0]}`
							: `Missing plugin path: ${missingPaths[0]}`
						: existingPaths.length
							? `Resolved through ${existingPaths[0]}`
							: 'No available plugin source found.',
					version: resolvedVersion ?? versionInfo.version,
					license:
						typeof parsed?.license === 'string' && parsed.license.trim()
							? parsed.license.trim()
							: (git?.license ?? 'Not declared'),
					source: existingPaths[0] ?? paths[0] ?? directory,
					tags: ['hconfig', origin],
					packageFile: entry.name,
					packagePath,
					origin,
					valid: !error,
					versionSource: git ? 'git' : managedVersion ? 'package' : versionInfo.source,
					gitRef: git?.ref ?? null,
					gitCommit: git?.commit ?? null,
					repositoryUrl: repo ?? null,
					availableVersions,
					availableVersionDates,
					installedVersions,
					sources: visibleSources,
					stalePaths
				},
				enabled: enabled === true,
				conditional: parsed?.enable !== undefined && typeof parsed.enable !== 'boolean',
				undetermined: enabled === undefined,
				valid: !error,
				packagePath,
				origin,
				paths,
				existingPaths,
				missingPaths,
				stalePaths,
				resolvedVersion,
				resolvedCommit,
				payloadPath,
				hpmMetadataStale,
				hpmMetadataSource,
				hpmMetadataInvalid,
				hpmMetadataIssues: hpmMetadataStructure.issues,
				usesLegacyPath: parsed ? shouldWarnForLegacyPath(version, parsed) : false,
				pathAliasConflict: parsed ? findPathAliasConflict(parsed) : null,
				pathAliasLocationIssue,
				undefinedVariableReferences,
				issueKinds: packageConfigIssueKinds({
					valid: !error,
					error,
					stalePaths,
					missingPaths,
					existingPaths,
					usesLegacyPath: parsed ? shouldWarnForLegacyPath(version, parsed) : false,
					pathAliasConflict: parsed ? findPathAliasConflict(parsed) : null,
					pathAliasLocationIssue,
					undefinedVariableReferences,
					hpmMetadataStale,
					hpmMetadataInvalid
				}),
				sources: visibleSources,
				error
			};

			packages.set(key, packageConfig);
		}
	}
	for (const pkg of packages.values()) {
		const text = texts.get(pkg.packagePath);
		if (text !== undefined)
			pkg.editorIssues = editorIssues(text, pkg.packagePath, variables, names);
	}
	return packages;
}

export function mergePluginRecords(left: PluginRecord, right: PluginRecord): PluginRecord {
	const sources = mergePluginSources([...(left.sources ?? []), ...(right.sources ?? [])]);
	const primary =
		sources.find((source) => source.exists && source.version) ??
		sources.find((source) => source.exists) ??
		sources[0];
	const knownVersion = [left, right].find((plugin) => plugin.version !== 'Unversioned');
	const officialRecord = [left, right].find(
		(plugin) => plugin.origin === 'install' || plugin.origin === 'site'
	);
	const installedVersions = uniqueStrings([
		...(left.installedVersions ?? []),
		...(right.installedVersions ?? []),
		...sources
			.filter((source) => source.exists && source.version)
			.map((source) => source.version as string)
	]);

	return {
		...left,
		origin: officialRecord?.origin ?? left.origin,
		author: left.author ?? right.author,
		valid: left.valid || right.valid,
		tags: uniqueStrings([...left.tags, ...right.tags]),
		source: primary?.path ?? left.source,
		version: primary?.version ?? knownVersion?.version ?? left.version,
		versionSource: primary?.versionSource ?? knownVersion?.versionSource ?? left.versionSource,
		gitRef: primary?.gitRef ?? left.gitRef ?? right.gitRef,
		gitCommit: primary?.gitCommit ?? left.gitCommit ?? right.gitCommit,
		gitTag: primary?.gitTag ?? left.gitTag ?? right.gitTag,
		gitBranch: primary?.gitBranch ?? left.gitBranch ?? right.gitBranch,
		repositoryUrl: primary?.repositoryUrl ?? left.repositoryUrl ?? right.repositoryUrl,
		availableVersions: uniqueStrings([
			...(left.availableVersions ?? []),
			...(right.availableVersions ?? []),
			...sources.flatMap((source) => source.availableVersions ?? [])
		]),
		availableVersionDates: Object.assign(
			{},
			left.availableVersionDates,
			right.availableVersionDates,
			...sources.map((source) => source.availableVersionDates ?? {})
		),
		installedVersions,
		sources,
		stalePaths: uniqueStrings([...(left.stalePaths ?? []), ...(right.stalePaths ?? [])])
	};
}

export function mergePluginSources(sources: PluginSource[]): PluginSource[] {
	const merged = new Map<string, PluginSource>();

	for (const source of sources) {
		const key = sourcePathKey(source.path);
		const existing = merged.get(key);
		if (!existing) {
			merged.set(key, { ...source });
			continue;
		}

		const preferred = existing.version ? existing : source;
		merged.set(key, {
			...existing,
			...preferred,
			exists: existing.exists || source.exists,
			gitRef: existing.gitRef ?? source.gitRef,
			gitCommit: existing.gitCommit ?? source.gitCommit,
			gitTag: existing.gitTag ?? source.gitTag,
			gitBranch: existing.gitBranch ?? source.gitBranch,
			repositoryUrl: existing.repositoryUrl ?? source.repositoryUrl,
			availableVersions: uniqueStrings([
				...(existing.availableVersions ?? []),
				...(source.availableVersions ?? [])
			]),
			availableVersionDates: Object.assign(
				{},
				existing.availableVersionDates,
				source.availableVersionDates
			)
		});
	}

	return [...merged.values()];
}

function uniqueStrings(values: string[]): string[] {
	return [...new Set(values.filter(Boolean))];
}

function sourcePathKey(value: string): string {
	const normalized = path.normalize(value.replace(/[;]+$/, ''));
	return isWindows ? normalized.toLowerCase() : normalized;
}

export function isManagedHpmPath(
	candidate: string,
	packageValue?: Record<string, unknown>
): boolean {
	const normalized = candidate.replace(/[\\/]+/g, '/').toLowerCase();
	const hpmMetadata = packageValue?.hpm;
	return (
		(isRecord(hpmMetadata) && hpmMetadata.managed === true) || normalized.includes('/hpm/plugins/')
	);
}

export function packageRoots(
	root: string,
	userPreferences: string,
	version: string,
	variables: Record<string, string>
): Array<{ directory: string; origin: PackageOrigin }> {
	const roots: Array<{ directory: string; origin: PackageOrigin }> = [
		{ directory: path.join(userPreferences, 'packages'), origin: 'user' as const },
		...(isWindows
			? [
					{
						directory: path.join(os.homedir(), 'Documents', `houdini${version}`, 'packages'),
						origin: 'user' as const
					}
				]
			: []),
		{ directory: path.join(root, 'packages'), origin: 'install' as const },
		{ directory: path.join(path.dirname(root), 'sidefx_packages'), origin: 'site' as const }
	];

	if (variables.HSITE)
		roots.push({
			directory: path.join(variables.HSITE, 'houdini' + version, 'packages'),
			origin: 'site'
		});
	for (const directory of splitHoudiniPath(variables.HOUDINI_PACKAGE_DIR, variables)) {
		roots.push({ directory, origin: directory.includes('sidefx_packages') ? 'site' : 'unknown' });
	}

	return roots.filter(
		(item, index, all) =>
			existsSync(item.directory) &&
			all.findIndex(
				(candidate) => path.normalize(candidate.directory) === path.normalize(item.directory)
			) === index
	);
}

export function resolvePackagePaths(
	value: Record<string, unknown>,
	variables: Record<string, string>,
	packageDirectory: string
): string[] {
	return resolvePackagePathEntries(value, variables, packageDirectory).map(
		(entry) => entry.resolved
	);
}

export function resolvePackagePathEntries(
	value: Record<string, unknown>,
	variables: Record<string, string>,
	packageDirectory: string
): Array<{ raw: string; resolved: string }> {
	const { paths, rawPaths } = evaluatePackage(
		value,
		{ ...variables, HOUDINI_PACKAGE_PATH: packageDirectory },
		pathDelimiter
	);
	return paths
		.map((entry) =>
			entry
				.trim()
				.replace(/(?:;&|;)+$/, '')
				.replace(/[/\\]+$/, '')
		)
		.map((entry) => (path.isAbsolute(entry) ? entry : path.resolve(packageDirectory, entry)))
		.map((entry) => path.normalize(entry))
		.map((resolved, index) => ({ raw: rawPaths[index], resolved }))
		.filter(
			(entry, index, all) =>
				entry.resolved &&
				all.findIndex(
					(candidate) => sourcePathKey(candidate.resolved) === sourcePathKey(entry.resolved)
				) === index
		);
}

export async function findMissingPackagePaths(paths: string[]): Promise<string[]> {
	const results = await Promise.all(
		paths.map(async (candidate) => {
			try {
				await stat(candidate);
				return null;
			} catch {
				return candidate;
			}
		})
	);

	return results.filter((candidate): candidate is string => candidate !== null);
}

export function resolvePackageTargetStatus(
	packageConfig:
		| {
				valid: boolean;
				enabled: boolean;
				existingPaths: string[];
				missingPaths: string[];
				stalePaths?: string[];
				usesLegacyPath?: boolean;
				pathAliasConflict?: PackagePathAliasConflict | null;
				pathAliasLocationIssue?: PackagePathAliasLocationIssue | null;
				undefinedVariableReferences?: string[];
		  }
		| undefined
): HoudiniDiscoveryResponse['targets'][number]['status'] {
	if (!packageConfig) return 'missing';
	if ('undetermined' in packageConfig && packageConfig.undetermined) return 'warning';
	if (!packageConfig.valid) return 'warning';
	if (packageConfig.missingPaths.length && !packageConfig.existingPaths.length) return 'missing';
	if (packageConfig.stalePaths?.length && !packageConfig.existingPaths.length) return 'missing';
	if (packageConfig.missingPaths.length) return 'warning';
	if (packageConfig.stalePaths?.length) return 'warning';
	if (packageConfig.usesLegacyPath) return 'warning';
	if (packageConfig.pathAliasConflict) return 'warning';
	if (packageConfig.pathAliasLocationIssue) return 'warning';
	if (packageConfig.undefinedVariableReferences?.length) return 'warning';
	return packageConfig.enabled ? 'enabled' : 'disabled';
}

export function findUndefinedVariableReferences(
	value: Record<string, unknown>,
	variables: Record<string, string>,
	recognizedVariableNames: readonly string[] = hconfigKnownVariableNames
): string[] {
	const references = new Set<string>();
	collectVariableReferences(value, references);
	const recognizedVariables = new Set([...Object.keys(variables), ...recognizedVariableNames]);
	return [...references]
		.filter((reference) => !recognizedVariables.has(reference))
		.filter((reference) => !hasJsonKey(value, reference))
		.sort((left, right) => left.localeCompare(right));
}

function hasJsonKey(value: unknown, key: string): boolean {
	if (Array.isArray(value)) return value.some((entry) => hasJsonKey(entry, key));
	if (!isRecord(value)) return false;
	return (
		Object.prototype.hasOwnProperty.call(value, key) ||
		Object.values(value).some((entry) => hasJsonKey(entry, key))
	);
}

function collectVariableReferences(value: unknown, references: Set<string>): void {
	if (typeof value === 'string') {
		for (const match of value.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) {
			references.add(match[1]);
		}
		return;
	}
	if (Array.isArray(value)) {
		for (const entry of value) collectVariableReferences(entry, references);
		return;
	}
	if (isRecord(value)) {
		for (const entry of Object.values(value)) collectVariableReferences(entry, references);
	}
}

export function shouldWarnForLegacyPath(version: string, value: Record<string, unknown>): boolean {
	const [major, minor] = version.split('.').map(Number);
	if (!hasPathKeyword(value)) return false;
	if (!Number.isFinite(major) || !Number.isFinite(minor)) return true;
	return major > 19 || (major === 19 && minor > 5);
}

function hasPathKeyword(value: Record<string, unknown>): boolean {
	return Object.prototype.hasOwnProperty.call(value, 'path');
}

function splitHoudiniPath(value: string | undefined, variables: Record<string, string>): string[] {
	if (!value) return [];

	return value
		.split(pathDelimiter)
		.map((entry) => entry.trim())
		.filter((entry) => entry && entry !== '&' && entry !== '@')
		.map((entry) => expandHoudiniPath(entry, variables));
}

function expandHoudiniPath(value: string, variables: Record<string, string>): string {
	return value
		.replaceAll('$HFS', variables.HFS ?? '')
		.replaceAll('$HOUDINI_USER_PREF_DIR', variables.HOUDINI_USER_PREF_DIR ?? '')
		.replaceAll('$HOME', variables.HOME ?? os.homedir())
		.replaceAll('%HFS%', variables.HFS ?? '')
		.replaceAll('%HOUDINI_USER_PREF_DIR%', variables.HOUDINI_USER_PREF_DIR ?? '')
		.replace(/[/\\]+$/, '');
}

function platformFromValue(value: string | undefined): HoudiniPlatform {
	if (value?.toLowerCase().includes('windows')) return 'Windows';
	if (value?.toLowerCase().includes('linux')) return 'Linux';
	if (value?.toLowerCase().includes('mac')) return 'macOS';
	return process.platform === 'win32'
		? 'Windows'
		: process.platform === 'linux'
			? 'Linux'
			: 'Unknown';
}

function sitePackageApplies(fileName: string, version: string): boolean {
	const versions = fileName.match(/\d+\.\d+/g);
	return !versions?.length || versions.includes(version);
}

type InspectedPluginSource = {
	source: PluginSource;
	metadata: GitMetadata | null;
};

async function inspectGitSources(
	paths: string[],
	cache: Map<string, Promise<GitMetadata | null>>,
	syncRemoteGit: boolean
): Promise<InspectedPluginSource[]> {
	return Promise.all(
		paths.map(async (candidate) => {
			const exists = await pathExists(candidate);
			const key = `${path.normalize(candidate).toLowerCase()}|${syncRemoteGit ? 'remote' : 'local'}`;
			let metadataPromise = cache.get(key);
			if (!metadataPromise) {
				metadataPromise = exists ? inspectGitPath(candidate, syncRemoteGit) : Promise.resolve(null);
				cache.set(key, metadataPromise);
			}

			const metadata = await metadataPromise;
			return {
				metadata,
				source: {
					path: candidate,
					checkoutRoot: metadata?.checkoutRoot,
					exists,
					version: metadata?.ref ?? null,
					versionSource: metadata ? 'git' : 'unknown',
					gitRef: metadata?.ref ?? null,
					gitCommit: metadata?.commit ?? null,
					gitTag: metadata?.tag ?? null,
					gitBranch: metadata?.branch ?? null,
					repositoryUrl: metadata?.repositoryUrl ?? null,
					availableVersions: metadata?.availableVersions ?? [],
					availableVersionDates: metadata?.availableVersionDates ?? {}
				}
			};
		})
	);
}

export async function inspectGitPath(
	candidate: string,
	syncRemoteGit: boolean
): Promise<GitMetadata | null> {
	const runGit = async (args: string[]): Promise<string> => {
		try {
			const result = await execFileAsync('git', ['-C', candidate, ...args], {
				encoding: 'utf8',
				maxBuffer: 256 * 1024,
				timeout: 5000,
				windowsHide: true,
				env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
			});
			return result.stdout.trim();
		} catch {
			return '';
		}
	};

	const repositoryRoot = await runGit(['rev-parse', '--show-toplevel']);
	if (!repositoryRoot) return null;

	const [description, tag, branch, commit, remote, localTags, tagDates, trackedFiles] =
		await Promise.all([
			runGit(['describe', '--tags', '--always', '--dirty']),
			runGit(['describe', '--tags', '--exact-match', 'HEAD']),
			runGit(['symbolic-ref', '--short', '-q', 'HEAD']),
			runGit(['rev-parse', '--short', 'HEAD']),
			runGit(['config', '--get', 'remote.origin.url']),
			runGit(['tag', '--sort=-version:refname']),
			runGit([
				'for-each-ref',
				'--format=%(refname:short)%09%(creatordate:iso-strict)',
				'refs/tags'
			]),
			runGit(['ls-tree', '-r', '--name-only', 'HEAD'])
		]);
	const remoteTags =
		syncRemoteGit && remote
			? await runGit(['ls-remote', '--tags', '--refs', '--sort=-version:refname', 'origin'])
			: '';

	const repositoryUrl = normalizeRepositoryUrl(remote);

	return {
		checkoutRoot: path.normalize(repositoryRoot),
		ref: description || commit || 'git',
		tag: tag || null,
		branch: branch || null,
		commit,
		author: githubAccountFromRepositoryUrl(repositoryUrl),
		repositoryUrl,
		license: detectLicenseFile(trackedFiles),
		availableVersions: resolveAvailableGitTags(localTags, remoteTags),
		availableVersionDates: parseGitTagDates(tagDates)
	};
}

function detectLicenseFile(trackedFiles: string): string | null {
	const licenseFile = trackedFiles.split(/\r?\n/).find((file) => {
		const name = path.basename(file).toLowerCase();
		return /^licen[cs]e(?:[._-]|$)/.test(name) || /^copying(?:[._-]|$)/.test(name);
	});
	return licenseFile ? 'License file present' : null;
}

export function resolveAvailableGitTags(localOutput: string, remoteOutput: string): string[] {
	const remoteTags = parseRemoteGitTags(remoteOutput);
	if (remoteTags.length) return remoteTags;

	return [
		...new Set(
			localOutput
				.split(/\r?\n/)
				.map((tag) => tag.trim())
				.filter(Boolean)
		)
	];
}

export function parseGitTagDates(output: string): Record<string, string> {
	const dates: Record<string, string> = {};
	for (const line of output.split(/\r?\n/)) {
		const separator = line.indexOf('\t');
		if (separator < 1) continue;
		const tag = line.slice(0, separator).trim();
		const date = line.slice(separator + 1).trim();
		if (tag && date) dates[tag] = date;
	}
	return dates;
}

function parseRemoteGitTags(output: string): string[] {
	const tags: string[] = [];

	for (const line of output.split(/\r?\n/)) {
		const match = line.match(/\srefs\/tags\/(.+)$/);
		if (!match) continue;

		const tag = match[1].endsWith('^{}') ? match[1].slice(0, -3) : match[1];
		if (tag && !tags.includes(tag)) tags.push(tag);
	}

	return tags;
}

export function normalizeRepositoryUrl(remote: string): string | null {
	const value = remote.trim();
	if (!value) return null;

	if (value.startsWith('git@')) {
		const separator = value.indexOf(':');
		if (separator > 4) {
			return `https://${value.slice(4, separator)}/${value.slice(separator + 1)}`.replace(
				/\.git$/,
				''
			);
		}
	}

	if (value.startsWith('ssh://')) {
		return value.replace(/^ssh:\/\/(?:git@)?/, 'https://').replace(/\.git$/, '');
	}

	return value.replace(/\.git$/, '');
}

export function githubAccountFromRepositoryUrl(repositoryUrl: string | null): string | null {
	if (!repositoryUrl) return null;

	try {
		const url = new URL(repositoryUrl);
		if (url.hostname.toLowerCase() !== 'github.com') return null;

		const account = url.pathname.split('/').filter(Boolean)[0];
		return account ? decodeURIComponent(account) : null;
	} catch {
		return null;
	}
}

export function repositoryNameFromUrl(repositoryUrl: string | null | undefined): string | null {
	if (!repositoryUrl) return null;

	try {
		const url = new URL(repositoryUrl);
		const repository = url.pathname.split('/').filter(Boolean).at(-1);
		if (!repository) return null;
		return decodeURIComponent(repository).replace(/\.git$/i, '') || null;
	} catch {
		return null;
	}
}

function packageId(fileName: string): string {
	return `package:${path
		.basename(fileName, path.extname(fileName))
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')}`;
}

export function formatPackageName(fileName: string): string {
	return path.basename(fileName, path.extname(fileName));
}

export function resolvePluginVersion(
	fileName: string,
	git: GitMetadata | null
): { version: string; source: PluginVersionSource } {
	if (git) return { version: git.ref, source: 'git' };

	const filenameVersion = packageVersion(fileName);
	return filenameVersion === 'Unversioned'
		? { version: filenameVersion, source: 'unknown' }
		: { version: filenameVersion, source: 'filename' };
}

function packageVersion(fileName: string): string {
	return fileName.match(/\d+(?:\.\d+){1,2}/)?.[0] ?? 'Unversioned';
}

function makeInstallId(root: string, identity: InstallIdentity): string {
	const suffix = createHash('sha1')
		.update(path.normalize(root).toLowerCase())
		.digest('hex')
		.slice(0, 8);
	return `install:${identity.version}-${identity.build}-${suffix}`;
}

function makeFailedInstall(
	root: string,
	identity: InstallIdentity,
	installId: string,
	message: string,
	scannedAt: string
): HoudiniInstall {
	const userPreferences = path.join(os.homedir(), `houdini${identity.version}`);
	return {
		id: installId,
		label: `Houdini ${identity.version}`,
		version: identity.version,
		build: identity.build,
		platform: platformFromValue(undefined),
		architecture: process.arch === 'x64' ? 'x86_64' : process.arch,
		role: 'Detected install with errors',
		hfs: root,
		hconfig: path.join(root, 'bin', hconfigName),
		userPreferences,
		packageDirectory: path.join(userPreferences, 'packages'),
		packageRoots: [],
		packageCount: 0,
		packageFiles: [],
		houdiniPath: [],
		variables: {},
		hconfigOutput: '',
		hconfigOutputCapturedAt: scannedAt,
		health: 'error',
		diagnostics: [message],
		scannedAt
	};
}

function compareInstalls(left: HoudiniInstall, right: HoudiniInstall): number {
	const versionCompare = compareNumericVersion(right.version, left.version);
	if (versionCompare) return versionCompare;
	return Number(right.build) - Number(left.build);
}

function compareNumericVersion(left: string, right: string): number {
	const leftParts = left.split('.').map(Number);
	const rightParts = right.split('.').map(Number);
	for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
		const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
		if (difference) return difference;
	}
	return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function directoryEntries(directory: string) {
	try {
		return await readdir(directory, { withFileTypes: true });
	} catch {
		return [];
	}
}

async function pathExists(filePath: string): Promise<boolean> {
	try {
		await stat(filePath);
		return true;
	} catch {
		return false;
	}
}

async function fileExists(filePath: string): Promise<boolean> {
	try {
		return (await stat(filePath)).isFile();
	} catch {
		return false;
	}
}
