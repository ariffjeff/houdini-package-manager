import { afterEach, describe, expect, it } from 'vitest';
import {
	clearGithubRepositoryCache,
	githubChoices,
	githubRevision,
	parseGithubRepositoryUrl,
	resolveGithubRepository
} from './github';
import { normalizeGithubRepositoryUrl } from '../../plugin-discovery/repository-url';

afterEach(() => clearGithubRepositoryCache());

describe('GitHub repository parsing', () => {
	it('canonicalizes browser and SSH repository URLs', () => {
		const canonicalUrl = 'https://github.com/toadstorm/MOPS';
		expect(parseGithubRepositoryUrl('https://github.com/toadstorm/MOPS.git')).toMatchObject({
			owner: 'toadstorm',
			repository: 'MOPS',
			url: canonicalUrl
		});
		for (const input of [
			'github.com/toadstorm/MOPS',
			'https://github.com/toadstorm/MOPS',
			'www.github.com/toadstorm/MOPS'
		]) {
			expect(parseGithubRepositoryUrl(input).url).toBe(canonicalUrl);
		}
		expect(
			new Set(
				[
					'github.com/toadstorm/MOPS',
					'https://github.com/toadstorm/MOPS',
					'www.github.com/toadstorm/MOPS'
				].map(normalizeGithubRepositoryUrl)
			)
		).toEqual(new Set(['https://github.com/toadstorm/mops']));
		expect(parseGithubRepositoryUrl('git@github.com:toadstorm/MOPS.git').url).toBe(canonicalUrl);
	});

	it('falls back to a license file when GitHub reports NOASSERTION', async () => {
		const fetcher = async (input: RequestInfo | URL) => {
			const url = input.toString();
			if (url.endsWith('/repos/qLab/qLib')) {
				return Response.json({
					name: 'qLib',
					owner: { login: 'qLab' },
					description: 'A procedural asset library for SideFX Houdini.',
					default_branch: 'master',
					license: { name: 'Other', spdx_id: 'NOASSERTION' }
				});
			}
			if (url.includes('/tags?')) return Response.json([]);
			if (url.includes('/git/trees/')) {
				return Response.json({ tree: [{ path: 'LICENSE', type: 'blob' }] });
			}
			throw new Error(`Unexpected request: ${url}`);
		};

		const result = await resolveGithubRepository('https://github.com/qLab/qLib', fetcher);
		expect(result.license).toBe('License file present');
	});

	it('uses a server-side GitHub token for authenticated API requests', async () => {
		const previousToken = process.env.GITHUB_TOKEN;
		process.env.GITHUB_TOKEN = 'test-private-token';
		try {
			let authorization = '';
			const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
				authorization = new Headers(init?.headers).get('authorization') ?? '';
				const url = input.toString();
				if (url.endsWith('/repos/private-owner/private-repo')) {
					return Response.json({
						name: 'Private',
						owner: { login: 'private-owner' },
						default_branch: 'main'
					});
				}
				if (url.includes('/tags?')) return Response.json([]);
				if (url.includes('/git/trees/')) return Response.json({ tree: [] });
				throw new Error(`Unexpected request: ${url}`);
			};
			await resolveGithubRepository('https://github.com/private-owner/private-repo', fetcher);
			expect(authorization).toBe('Bearer test-private-token');
		} finally {
			if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
			else process.env.GITHUB_TOKEN = previousToken;
		}
	});

	it('rejects branch, file, and non-GitHub URLs', () => {
		expect(() => parseGithubRepositoryUrl('not a url')).toThrow(
			'Enter a valid GitHub repository URL.'
		);
		expect(() => parseGithubRepositoryUrl('https://github.com/toadstorm/MOPS/tree/main')).toThrow(
			'Use a repository URL'
		);
		expect(() => parseGithubRepositoryUrl('https://gitlab.com/toadstorm/MOPS')).toThrow(
			'Only public github.com'
		);
	});
});

describe('GitHub repository resolution', () => {
	it('returns metadata, tags, default branch, and package files', async () => {
		const fetcher = async (input: RequestInfo | URL) => {
			const url = input.toString();
			if (url.endsWith('/repos/toadstorm/MOPS')) {
				return Response.json({
					name: 'MOPS',
					owner: { login: 'toadstorm' },
					description: 'Motion graphics toolkit',
					default_branch: 'main',
					license: { spdx_id: 'MIT' }
				});
			}
			if (url.includes('/tags?')) {
				return Response.json([
					{
						name: 'v1.10.0',
						commit: { url: 'https://api.github.com/repos/toadstorm/MOPS/commits/abc123' }
					}
				]);
			}
			if (url.includes('/commits/abc123')) {
				return Response.json({
					commit: { committer: { date: '2025-03-04T12:00:00Z' } }
				});
			}
			if (url.includes('/git/trees/')) {
				return Response.json({
					tree: [
						{ path: 'MOPS.json', type: 'blob' },
						{ path: 'package.json', type: 'blob' }
					]
				});
			}
			throw new Error(`Unexpected request: ${url}`);
		};

		const result = await resolveGithubRepository('https://github.com/toadstorm/MOPS', fetcher);
		expect(result).toMatchObject({
			displayName: 'MOPS',
			author: 'toadstorm',
			defaultBranch: 'main',
			packageFiles: ['MOPS.json']
		});
		expect(result.versions).toEqual([
			{
				value: 'v1.10.0',
				kind: 'tag',
				isLatest: true,
				url: 'https://github.com/toadstorm/MOPS/releases/tag/v1.10.0',
				date: '2025-03-04T12:00:00Z'
			}
		]);
	});
});

it('shares tag requests across pages and resolves a pinned version with only one tree request', async () => {
	const urls: string[] = [];
	const sha = 'a'.repeat(40);
	const fetcher = async (input: RequestInfo | URL) => {
		const url = String(input);
		urls.push(url);
		if (url.includes('/tags?'))
			return Response.json(
				Array.from({ length: 50 }, (_, i) => ({ name: 'v' + i, commit: { sha } }))
			);
		if (url.includes('/git/trees/')) return Response.json({ tree: [] });
		if (url.includes('/branches?') || url.includes('/commits?')) return Response.json([]);
		return Response.json({});
	};
	const repo = 'https://github.com/example/tools';
	const [snapshot] = await Promise.all([
		resolveGithubRepository(repo, fetcher),
		githubChoices(repo, fetcher)
	]);
	expect(snapshot.versions).toHaveLength(50);
	expect(urls.filter((u) => u.includes('/tags?'))).toHaveLength(1);
	expect(urls.filter((u) => u.includes('/commits/'))).toHaveLength(1);
	urls.length = 0;
	await githubRevision(repo, sha, fetcher);
	await githubRevision(repo, sha, fetcher);
	expect(urls).toEqual([
		'https://api.github.com/repos/example/tools/git/trees/' + sha + '?recursive=1'
	]);
});
it('respects Retry-After across repository requests', async () => {
	let count = 0;
	const fetcher = async () => {
		count++;
		return new Response('', { status: 429, headers: { 'retry-after': '120' } });
	};
	for (const repo of ['first', 'second'])
		await expect(
			resolveGithubRepository('https://github.com/example/' + repo, fetcher)
		).rejects.toThrow('Try again after');
	expect(count).toBe(1);
});
