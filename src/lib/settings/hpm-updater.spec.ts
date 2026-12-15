import { describe, expect, it, vi } from 'vitest';
import { fetchHpmReleases, isHpmUpdateAvailable, isHpmVersionLatest } from './hpm-updater';

describe('HPM updater settings', () => {
	it('recognizes when the installed HPM version matches the latest release', () => {
		expect(isHpmVersionLatest('3.0.0-alpha.1', 'v3.0.0-alpha.1')).toBe(true);
		expect(isHpmVersionLatest('3.0.0-alpha.1', 'v3.1.0')).toBe(false);
	});

	it('detects a newer HPM release', () => {
		expect(isHpmUpdateAvailable('3.0.0-alpha.1', 'v3.1.0')).toBe(true);
		expect(isHpmUpdateAvailable('3.1.0', 'v3.0.0')).toBe(false);
	});

	it('loads published GitHub releases and excludes drafts', async () => {
		const fetcher = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => [
				{
					id: 1,
					tag_name: 'v3.1.0',
					name: 'HPM 3.1',
					body: 'Release notes',
					html_url: 'https://github.com/ariffjeff/houdini-package-manager/releases/tag/v3.1.0',
					prerelease: false,
					draft: false,
					published_at: '2026-01-01T00:00:00Z'
				},
				{
					id: 2,
					tag_name: 'v3.2.0-draft',
					name: null,
					body: null,
					html_url: 'https://example.com/draft',
					prerelease: true,
					draft: true,
					published_at: null
				}
			]
		});

		const releases = await fetchHpmReleases(fetcher as unknown as typeof fetch);

		expect(releases).toHaveLength(1);
		expect(releases[0].tag_name).toBe('v3.1.0');
	});
});
