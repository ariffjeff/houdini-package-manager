import { describe, expect, it, vi } from 'vitest';
import {
	fetchHpmReleases,
	readAutoCheckHpmUpdates,
	persistAutoCheckHpmUpdates
} from './hpm-updater';

describe('HPM updater settings', () => {
	it('defaults automatic checks on and persists the opt-out', () => {
		const values = new Map<string, string>();
		const storage = {
			getItem(key: string) {
				return values.get(key) ?? null;
			},
			setItem(key: string, value: string) {
				values.set(key, value);
			}
		};

		expect(readAutoCheckHpmUpdates(storage)).toBe(true);
		expect(persistAutoCheckHpmUpdates(storage, false)).toBe(false);
		expect(readAutoCheckHpmUpdates(storage)).toBe(false);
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
