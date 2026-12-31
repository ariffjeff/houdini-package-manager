import type { PluginDiscoveryVersion } from '../../plugin-discovery/types.js';
import {
	parseGithubRepositoryUrl,
	type GithubRepository
} from '../../plugin-discovery/repository-url.js';

export { parseGithubRepositoryUrl };
export type { GithubRepository };

const githubApiBase = 'https://api.github.com';
const cacheDuration = 5 * 60 * 1000;
const requestTimeout = 10_000;
const metadataCache = new Map<string, { expiresAt: number; value: GithubRepositorySnapshot }>();

function githubAuthHeaders(): Record<string, string> {
	const token = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
	return token ? { authorization: `Bearer ${token}` } : {};
}

export type GithubRepositorySnapshot = {
	repository: GithubRepository;
	displayName: string;
	description: string;
	author: string;
	license: string;
	defaultBranch: string;
	versions: PluginDiscoveryVersion[];
	packageFiles: string[];
};

type GithubRepositoryResponse = {
	name?: unknown;
	full_name?: unknown;
	description?: unknown;
	default_branch?: unknown;
	owner?: { login?: unknown };
	license?: { spdx_id?: unknown; name?: unknown } | null;
};

type GithubTagResponse = {
	name?: unknown;
	commit?: {
		sha?: unknown;
		url?: unknown;
	};
};

type GithubCommitResponse = {
	commit?: {
		author?: { date?: unknown };
		committer?: { date?: unknown };
	};
};

type GithubTreeResponse = {
	truncated?: unknown;
	tree?: Array<{ path?: unknown; type?: unknown }>;
};

export async function resolveGithubRepository(
	input: string,
	fetcher: typeof fetch = fetch
): Promise<GithubRepositorySnapshot> {
	const repository = parseGithubRepositoryUrl(input);
	const cached = metadataCache.get(repository.url);
	if (cached && cached.expiresAt > Date.now()) return cached.value;

	const metadata = await requestGithub<GithubRepositoryResponse>(
		`${githubApiBase}${repository.apiPath}`,
		fetcher
	);
	const defaultBranchName = readString(metadata.default_branch) || 'main';
	const [tags, tree] = await Promise.all([
		requestGithub<GithubTagResponse[]>(
			`${githubApiBase}${repository.apiPath}/tags?per_page=100`,
			fetcher
		),
		requestGithub<GithubTreeResponse>(
			`${githubApiBase}${repository.apiPath}/git/trees/${encodeURIComponent(defaultBranchName)}?recursive=1`,
			fetcher
		)
	]);

	const versions = await createVersions(tags, defaultBranchName, repository, fetcher);
	const treeFiles = (tree.tree ?? []).filter(
		(entry): entry is { path: string; type?: unknown } =>
			typeof entry.path === 'string' && entry.type === 'blob'
	);
	const packageFiles = treeFiles
		.map((entry) => entry.path)
		.filter(isPossiblePackageFile)
		.sort((left, right) => left.localeCompare(right));
	const value: GithubRepositorySnapshot = {
		repository,
		displayName: readString(metadata.name) || repository.repository,
		description: readString(metadata.description) || 'No repository description provided.',
		author: readString(metadata.owner?.login) || repository.owner,
		license:
			normalizeGithubLicense(metadata.license) ||
			(treeFiles.some((entry) => isLicenseFile(entry.path))
				? 'License file present'
				: 'Not declared'),
		defaultBranch: defaultBranchName,
		versions,
		packageFiles
	};

	metadataCache.set(repository.url, { expiresAt: Date.now() + cacheDuration, value });
	return value;
}

export async function fetchGithubFile(
	repository: GithubRepository,
	ref: string,
	filePath: string,
	fetcher: typeof fetch = fetch
): Promise<string> {
	const encodedPath = filePath
		.split('/')
		.map((segment) => encodeURIComponent(segment))
		.join('/');
	const encodedRef = encodeURIComponent(ref);
	const url = `https://raw.githubusercontent.com/${repository.owner}/${repository.repository}/${encodedRef}/${encodedPath}`;
	const response = await fetcher(url, {
		headers: {
			'user-agent': 'houdini-package-manager',
			...githubAuthHeaders()
		},
		signal: AbortSignal.timeout(requestTimeout)
	});
	if (!response.ok) throw new Error(`GitHub file request failed with HTTP ${response.status}.`);
	return response.text();
}

export function clearGithubRepositoryCache(): void {
	metadataCache.clear();
	apiCache.clear();
	retryAt = 0;
}

// Share responses and in-flight requests between Discover and Configure.
const apiCache = new Map<string, { expiresAt: number; response: Promise<unknown> }>();
let retryAt = 0;
function limited() {
	return Error(
		'GitHub API rate limit reached. Try again after ' + new Date(retryAt).toLocaleString() + '.'
	);
}
async function requestGithub<T>(url: string, fetcher: typeof fetch): Promise<T> {
	const cached = apiCache.get(url);
	if (cached && cached.expiresAt > Date.now()) return cached.response as Promise<T>;
	if (retryAt > Date.now()) throw limited();
	if (apiCache.size >= 128) apiCache.delete(apiCache.keys().next().value!);
	const response = loadGithub<T>(url, fetcher);
	apiCache.set(url, { expiresAt: Date.now() + cacheDuration, response });
	try {
		return await response;
	} catch (error) {
		if (apiCache.get(url)?.response === response) apiCache.delete(url);
		throw error;
	}
}
async function loadGithub<T>(url: string, fetcher: typeof fetch): Promise<T> {
	let response: Response;
	try {
		response = await fetcher(url, {
			headers: {
				accept: 'application/vnd.github+json',
				'user-agent': 'houdini-package-manager',
				...githubAuthHeaders()
			},
			signal: AbortSignal.timeout(requestTimeout)
		});
	} catch (error) {
		const cause = error instanceof Error ? error : new Error(String(error));
		throw new Error(`GitHub could not be reached: ${cause.message}`, { cause: error });
	}

	if (!response.ok) {
		if (
			response.status === 429 ||
			(response.status === 403 &&
				(response.headers.get('x-ratelimit-remaining') === '0' ||
					response.headers.has('retry-after') ||
					/rate limit/i.test(await response.text())))
		) {
			const retry = Number(response.headers.get('retry-after'));
			const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
			retryAt = Math.max(
				retryAt,
				retry > 0 ? Date.now() + retry * 1000 : reset > Date.now() ? reset : Date.now() + 60000
			);
			throw limited();
		}
		if (response.status === 404) {
			throw new Error('The GitHub repository was not found or is not public.');
		}
		throw new Error(`GitHub request failed with HTTP ${response.status}.`);
	}

	return (await response.json()) as T;
}

async function createVersions(
	tags: GithubTagResponse[],
	defaultBranch: string,
	repository: GithubRepository,
	fetcher: typeof fetch
): Promise<PluginDiscoveryVersion[]> {
	const versions = await Promise.all(
		tags
			.map((tag) => ({ name: readString(tag.name), commitUrl: readString(tag.commit?.url) }))
			.filter((tag): tag is { name: string; commitUrl: string } => Boolean(tag.name))
			.map(async (tag, index) => ({
				value: tag.name,
				kind: 'tag' as const,
				isLatest: index === 0,
				url: `https://github.com/${repository.owner}/${repository.repository}/releases/tag/${encodeURIComponent(tag.name)}`,
				...(index === 0 &&
					(await fetchGithubCommitDate(repository, tag.commitUrl || tag.name, fetcher)
						.then((date) => (date ? { date } : {}))
						.catch(() => ({}))))
			}))
	);
	if (versions.length) return versions;

	return [
		{
			value: defaultBranch,
			label: `${defaultBranch} (default branch)`,
			kind: 'commit',
			isLatest: true
		}
	];
}

export async function fetchGithubCommitDate(
	repository: GithubRepository,
	commitUrlOrRef: string,
	fetcher: typeof fetch
): Promise<string | null> {
	const url = commitUrlOrRef.startsWith(githubApiBase)
		? commitUrlOrRef
		: `${githubApiBase}/repos/${repository.owner}/${repository.repository}/commits/${encodeURIComponent(commitUrlOrRef)}`;
	const response = await requestGithub<GithubCommitResponse>(url, fetcher);
	return (
		readString(response.commit?.committer?.date) ||
		readString(response.commit?.author?.date) ||
		null
	);
}

export function isPossiblePackageFile(filePath: string): boolean {
	const normalized = filePath.toLowerCase();
	if (!normalized.endsWith('.json')) return false;
	const fileName = normalized.split('/').at(-1) ?? normalized;
	return !['package.json', 'package-lock.json', 'composer.json', 'tsconfig.json'].includes(
		fileName
	);
}

function isLicenseFile(filePath: string): boolean {
	const fileName = filePath.split('/').at(-1)?.toLowerCase() ?? '';
	return /^licen[cs]e(?:[._-]|$)/.test(fileName) || /^copying(?:[._-]|$)/.test(fileName);
}

function normalizeGithubLicense(license: GithubRepositoryResponse['license']): string | null {
	const spdxId = readString(license?.spdx_id);
	if (spdxId && !['NOASSERTION', 'NONE'].includes(spdxId.toUpperCase())) return spdxId;

	const name = readString(license?.name);
	if (name && !['other', 'noassertion', 'none'].includes(name.toLowerCase())) return name;
	return null;
}

function readString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

export async function githubRevision(input: string, ref: string, fetcher: typeof fetch = fetch) {
	const repository = parseGithubRepositoryUrl(input);
	if (!ref.trim() || ref.startsWith('-') || [...ref].some((c) => c.charCodeAt(0) < 32))
		throw Error('Enter a tag, branch or commit.');
	const api = githubApiBase + repository.apiPath;
	const { sha } = /^[a-f0-9]{40}$/i.test(ref)
		? { sha: ref }
		: await requestGithub<{ sha: string }>(api + '/commits/' + encodeURIComponent(ref), fetcher);
	if (!/^[a-f0-9]{40}$/i.test(sha)) throw Error('GitHub did not return a full commit.');
	const tree = await requestGithub<GithubTreeResponse>(
		api + '/git/trees/' + sha + '?recursive=1',
		fetcher
	);
	if (tree.truncated)
		throw Error('Repository listing is incomplete. Select a smaller plugin repository.');
	const files = (tree.tree ?? []).flatMap((e) =>
		e.type === 'blob' && typeof e.path === 'string' && isPossiblePackageFile(e.path) ? [e.path] : []
	);
	return { repository, commit: sha, files };
}

// Browsing is independent of preparing a draft. A repository with limited
// API responses can still be opened with a known tag, branch or commit.
export async function githubChoices(input: string, fetcher: typeof fetch = fetch) {
	const repo = parseGithubRepositoryUrl(input);
	type Ref = { name: string; commit: { sha: string } };
	type Commit = { sha: string; commit: { message: string } };
	const base = githubApiBase + repo.apiPath;
	const results = await Promise.allSettled([
		requestGithub<Ref[]>(base + '/tags?per_page=100', fetcher),
		requestGithub<Ref[]>(base + '/branches?per_page=100', fetcher),
		requestGithub<Commit[]>(base + '/commits?per_page=50', fetcher)
	]);
	const [tags, branches, commits] = results;
	if (tags.status === 'rejected' && branches.status === 'rejected' && commits.status === 'rejected')
		throw tags.reason;
	return [
		...(tags.status === 'fulfilled'
			? tags.value.map((t) => ({ ref: t.name, kind: 'Tag' as const, sha: t.commit.sha }))
			: []),
		...(branches.status === 'fulfilled'
			? branches.value.map((b) => ({ ref: b.name, kind: 'Branch' as const, sha: b.commit.sha }))
			: []),
		...(commits.status === 'fulfilled'
			? commits.value.map((c) => ({
					ref: c.sha,
					kind: 'Commit' as const,
					sha: c.sha,
					summary: c.commit.message.split('\n')[0]
				}))
			: [])
	];
}
