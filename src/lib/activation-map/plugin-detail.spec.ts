import { describe, expect, it } from 'vitest';
import {
	localSourceCards,
	availablePluginUpdates,
	githubTagUrl,
	isGitTagVersion,
	sortAndMarkLatestVersionOptions
} from './plugin-detail';

describe('githubTagUrl', () => {
	it('builds a release URL for tags and rejects commit hashes', () => {
		expect(githubTagUrl('https://github.com/toadstorm/MOPS.git', 'v1.12')).toBe(
			'https://github.com/toadstorm/MOPS/releases/tag/v1.12'
		);
		expect(githubTagUrl('https://github.com/toadstorm/MOPS', 'abc1234')).toBeNull();
	});
});

describe('sortAndMarkLatestVersionOptions', () => {
	it('sorts numeric tags descending and marks only the actual highest tag latest', () => {
		const sorted = sortAndMarkLatestVersionOptions([
			{ value: 'v1.9.0', kind: 'tag' as const, isLatest: true },
			{ value: 'v1.12', kind: 'tag' as const, isLatest: false }
		]);

		expect(sorted).toEqual([
			{ value: 'v1.12', kind: 'tag', isLatest: true },
			{ value: 'v1.9.0', kind: 'tag', isLatest: false }
		]);
	});

	it('preserves the currently installed version flag while sorting', () => {
		const sorted = sortAndMarkLatestVersionOptions([
			{ value: 'v1.9.0', kind: 'tag' as const, isInstalled: true },
			{ value: 'v1.12', kind: 'tag' as const, isInstalled: false }
		]);

		expect(sorted.find((option) => option.value === 'v1.9.0')?.isInstalled).toBe(true);
		expect(sorted.find((option) => option.value === 'v1.12')?.isInstalled).toBe(false);
	});

	it('marks a commit latest only when no tagged versions exist', () => {
		const sorted = sortAndMarkLatestVersionOptions([
			{ value: 'main', kind: 'commit' as const, isLatest: false },
			{ value: 'dc60096', kind: 'commit' as const, isLatest: false }
		]);
		expect(sorted.filter((option) => option.isLatest)).toHaveLength(1);
	});
});

describe('isGitTagVersion', () => {
	it('distinguishes tags from commit descriptions and hashes', () => {
		expect(isGitTagVersion('v1.2')).toBe(true);
		expect(isGitTagVersion('v1.2-9-gdc60096')).toBe(false);
		expect(isGitTagVersion('v1.2-9-gdc60096-dirty')).toBe(false);
		expect(isGitTagVersion('dc60096')).toBe(false);
	});
});

describe('availablePluginUpdates', () => {
	it('does not report the base tag for an untagged commit ahead of it', () => {
		expect(
			availablePluginUpdates({
				version: 'v1.2-9-gdc60096',
				gitRef: 'v1.2-9-gdc60096',
				availableVersions: ['v1.2'],
				installedVersions: ['v1.2-9-gdc60096']
			})
		).toEqual([]);
	});

	it('reports only tags newer than the nearest tag for a non-tag commit', () => {
		expect(
			availablePluginUpdates({
				version: 'v1.2-9-gdc60096',
				gitRef: 'v1.2-9-gdc60096',
				availableVersions: ['v1.3', 'v1.2', 'v1.1'],
				installedVersions: ['v1.2-9-gdc60096']
			})
		).toEqual(['v1.3']);
	});

	it('falls back to installed version matching when no tag baseline exists', () => {
		expect(
			availablePluginUpdates({
				version: 'dc60096',
				gitRef: 'dc60096',
				availableVersions: ['v1.2', 'v1.1'],
				installedVersions: ['v1.1']
			})
		).toEqual(['v1.2']);
	});
});

it('groups the four qLib paths by checkout and preserves a second clone at the same tag', () => {
	const source = {
		checkoutRoot: 'C:/qLib',
		exists: true,
		version: 'v0.2.295',
		versionSource: 'git' as const
	};
	const sources = ['base', 'future', 'experimental', 'tools'].map((name) => ({
		...source,
		path: 'C:/qLib/' + name
	}));
	const cards = localSourceCards(
		[...sources, { ...source, path: 'C:/copy/base', checkoutRoot: 'C:/copy' }],
		[]
	);
	expect(cards.map((c) => c.source.path)).toEqual(['C:/qLib', 'C:/copy']);
});
