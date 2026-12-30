import { getPluginCatalog } from '../../plugin-discovery/catalog.js';
import type {
	PluginCatalogEntry,
	PluginDiscoveryCandidate,
	PluginDiscoveryResult,
	ResolvePluginRepositoriesResponse
} from '../../plugin-discovery/types.js';
import type { PackageManifestPreflight } from '../../houdini/types.js';
import {
	fetchGithubFile,
	fetchGithubCommitDate,
	parseGithubRepositoryUrl,
	resolveGithubRepository,
	type GithubRepositorySnapshot
} from './github.js';
import { inspectPackageConfig, toPackageManifestPreflight } from '../houdini/package-ingester.js';

type PackageFileInference = {
	packageFile: string;
	recognized: boolean;
	manifestPreflight: Record<string, PackageManifestPreflight>;
};

const maximumRepositories = 20;
export function validateRepositoryInputs(urls: unknown): string[] {
	if (!Array.isArray(urls) || !urls.length) {
		throw new Error('At least one GitHub repository URL is required.');
	}
	if (urls.length > maximumRepositories) {
		throw new Error(`A maximum of ${maximumRepositories} repositories can be resolved at once.`);
	}

	const values = urls.map((url) => {
		if (typeof url !== 'string' || !url.trim())
			throw new Error('Repository URLs must be non-empty strings.');
		return url.trim();
	});
	if (new Set(values.map((url) => url.toLowerCase())).size !== values.length) {
		throw new Error('Repository URLs must be unique.');
	}
	return values;
}

export async function resolvePluginRepositories(
	urls: string[],
	fetcher: typeof fetch = fetch
): Promise<ResolvePluginRepositoriesResponse> {
	const inputs = validateRepositoryInputs(urls);
	const catalog = getPluginCatalog();
	const results: PluginDiscoveryResult[] = [];

	for (const input of inputs) {
		try {
			const repository = parseGithubRepositoryUrl(input);
			const catalogEntry = catalog.find(
				(entry) => parseGithubRepositoryUrl(entry.repositoryUrl).url === repository.url
			);
			const snapshot = await resolveGithubRepository(repository.url, fetcher);
			const candidate = await createCandidate(snapshot, catalogEntry, fetcher);
			results.push({ input, candidate });
		} catch (error) {
			results.push({
				input,
				error: error instanceof Error ? error.message : String(error)
			});
		}
	}

	return { results };
}

export async function resolvePluginRepository(
	repositoryUrl: string,
	packageFile: string | undefined,
	fetcher: typeof fetch = fetch
): Promise<PluginDiscoveryCandidate> {
	const repository = parseGithubRepositoryUrl(repositoryUrl);
	const catalogEntry = getPluginCatalog().find(
		(entry) => parseGithubRepositoryUrl(entry.repositoryUrl).url === repository.url
	);
	const snapshot = await resolveGithubRepository(repository.url, fetcher);
	const candidate = await createCandidate(snapshot, catalogEntry, fetcher);
	if (packageFile && !candidate.packageFiles.includes(packageFile)) {
		throw new Error('The selected Houdini package manifest does not match the repository.');
	}
	return packageFile ? { ...candidate, packageFile } : candidate;
}

async function createCandidate(
	snapshot: GithubRepositorySnapshot,
	catalogEntry: PluginCatalogEntry | undefined,
	fetcher: typeof fetch
): Promise<PluginDiscoveryCandidate> {
	const inference = catalogEntry
		? await inspectPackageFiles(snapshot, [catalogEntry.packageFile], fetcher)
		: await inferPackageFile(snapshot, fetcher);
	const packageFile = catalogEntry?.packageFile ?? inference.packageFile;
	const pinnedCommitDate = catalogEntry?.pinnedCommit
		? await fetchGithubCommitDate(snapshot.repository, catalogEntry.pinnedCommit, fetcher).catch(
				() => null
			)
		: null;
	const versions = catalogEntry?.pinnedCommit
		? [
				...snapshot.versions,
				{
					value: catalogEntry.pinnedCommit,
					label: `Pinned commit ${catalogEntry.pinnedCommit.slice(0, 7)}`,
					kind: 'commit' as const,
					url: `https://github.com/${snapshot.repository.owner}/${snapshot.repository.repository}/commit/${catalogEntry.pinnedCommit}`,
					...(pinnedCommitDate ? { date: pinnedCommitDate } : {})
				}
			].filter(
				(version, index, allVersions) =>
					allVersions.findIndex((candidate) => candidate.value === version.value) === index
			)
		: catalogEntry?.provenanceByVersion
			? [
					...snapshot.versions,
					...Object.keys(catalogEntry.provenanceByVersion).map((version) => ({
						value: version,
						kind: /^[0-9a-f]{7,40}$/i.test(version) ? ('commit' as const) : ('tag' as const),
						isLatest: false,
						url: `https://github.com/${snapshot.repository.owner}/${snapshot.repository.repository}/${/^[0-9a-f]{7,40}$/i.test(version) ? 'commit' : 'releases/tag'}/${encodeURIComponent(version)}`
					}))
				].filter(
					(version, index, allVersions) =>
						allVersions.findIndex((candidate) => candidate.value === version.value) === index
				)
			: snapshot.versions;
	const warnings: string[] = [];
	if (!catalogEntry && snapshot.packageFiles.length > 1) {
		warnings.push(
			'The repository contains multiple JSON files; review and choose the Houdini package manifest in the installer.'
		);
	}
	if (!catalogEntry && snapshot.packageFiles.length === 0) {
		warnings.push(
			'No package JSON found. Configure can generate one for a Houdini resource directory.'
		);
	} else if (!catalogEntry && !inference.recognized) {
		warnings.push(
			'No recognizable Houdini package config was found; choose a JSON file in the installer if it is the package manifest.'
		);
	}
	if (packageFile.includes('/')) {
		warnings.push(
			`The package manifest is nested at ${packageFile}; HPM will place the config directly in the packages directory.`
		);
	}

	return {
		id: `github:${snapshot.repository.owner}/${snapshot.repository.repository}`.toLowerCase(),
		source: catalogEntry ? 'catalog' : 'github',
		mode: 'install',
		...(catalogEntry ? { catalogId: catalogEntry.id } : {}),
		...(catalogEntry?.pinnedCommit ? { pinnedCommit: catalogEntry.pinnedCommit } : {}),
		...(catalogEntry?.manifestBlobSha ? { manifestBlobSha: catalogEntry.manifestBlobSha } : {}),
		...(catalogEntry?.pinnedTag ? { pinnedTag: catalogEntry.pinnedTag } : {}),
		...(catalogEntry?.provenanceByVersion
			? { provenanceByVersion: catalogEntry.provenanceByVersion }
			: {}),
		name: catalogEntry?.name ?? snapshot.displayName,
		description: catalogEntry?.description ?? snapshot.description,
		author: catalogEntry?.author ?? snapshot.author,
		license: catalogEntry?.license ?? snapshot.license,
		repositoryUrl: snapshot.repository.url,
		owner: snapshot.repository.owner,
		repository: snapshot.repository.repository,
		defaultBranch: snapshot.defaultBranch,
		versions,
		packageFile,
		packageFiles: catalogEntry ? [catalogEntry.packageFile] : [...snapshot.packageFiles],
		manifestPreflight: inference.manifestPreflight,
		manifestSource: catalogEntry ? 'catalog' : 'repository',
		warnings: [...warnings],
		tags: [...(catalogEntry?.tags ?? [])]
	};
}

async function inferPackageFile(
	snapshot: GithubRepositorySnapshot,
	fetcher: typeof fetch
): Promise<PackageFileInference> {
	return inspectPackageFiles(snapshot, snapshot.packageFiles.slice(0, 12), fetcher);
}

async function inspectPackageFiles(
	snapshot: GithubRepositorySnapshot,
	filePaths: string[],
	fetcher: typeof fetch
): Promise<PackageFileInference> {
	const validFiles: string[] = [];
	const manifestPreflight: Record<string, PackageManifestPreflight> = {};
	for (const filePath of filePaths) {
		try {
			const content = await fetchGithubFile(
				snapshot.repository,
				snapshot.defaultBranch,
				filePath,
				fetcher
			);
			const inspection = inspectPackageConfig(content);
			manifestPreflight[filePath] = toPackageManifestPreflight(inspection);
			if (inspection.recognized && !inspection.fatal) validFiles.push(filePath);
		} catch {
			manifestPreflight[filePath] = {
				recognized: false,
				fatal: false,
				issues: [
					{
						code: 'inspection-unavailable',
						severity: 'warning',
						message: `Could not inspect ${filePath} during discovery; HPM will validate the checked-out file during installation.`
					}
				]
			};
		}
	}

	return {
		packageFile: validFiles[0] ?? filePaths[0] ?? '',
		recognized: validFiles.length > 0,
		manifestPreflight
	};
}
