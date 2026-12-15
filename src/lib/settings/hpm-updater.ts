import packageJson from '../../../package.json';

export const HPM_RELEASES_API =
	'https://api.github.com/repos/ariffjeff/houdini-package-manager/releases?per_page=100';
export const HPM_REPO_RELEASES_URL =
	'https://github.com/ariffjeff/houdini-package-manager/releases';
export const HPM_UPDATER_STATE_STORAGE_KEY = 'hpm:updater-state';

export const CURRENT_HPM_VERSION = packageJson.version;

export function isHpmVersionLatest(
	currentVersion: string,
	latestTagName: string | undefined
): boolean {
	if (!latestTagName) return false;
	return latestTagName.replace(/^v/i, '').toLowerCase() === currentVersion.toLowerCase();
}

export function isHpmUpdateAvailable(
	currentVersion: string,
	latestTagName: string | undefined
): boolean {
	if (!latestTagName) return false;

	const parseVersion = (version: string) => {
		const normalized = version.trim().replace(/^v/i, '');
		const [core = '', prerelease = ''] = normalized.split('-', 2);
		const parts = core.split('.').map((part) => Number.parseInt(part, 10));
		return {
			parts: [parts[0] || 0, parts[1] || 0, parts[2] || 0],
			prerelease
		};
	};

	const current = parseVersion(currentVersion);
	const latest = parseVersion(latestTagName);

	for (let index = 0; index < 3; index += 1) {
		if (latest.parts[index] !== current.parts[index]) {
			return latest.parts[index] > current.parts[index];
		}
	}

	if (latest.prerelease === current.prerelease) return false;
	if (!latest.prerelease) return true;
	if (!current.prerelease) return false;
	return latest.prerelease.localeCompare(current.prerelease) > 0;
}

export type HpmRelease = {
	id: number;
	tag_name: string;
	name: string | null;
	body: string | null;
	html_url: string;
	prerelease: boolean;
	draft: boolean;
	published_at: string | null;
	assets?: Array<{
		name: string;
		browser_download_url: string;
	}>;
};

export function isHpmRelease(value: unknown): value is HpmRelease {
	if (!value || typeof value !== 'object') return false;
	const release = value as Partial<HpmRelease>;
	return (
		typeof release.id === 'number' &&
		typeof release.tag_name === 'string' &&
		typeof release.html_url === 'string' &&
		typeof release.prerelease === 'boolean' &&
		typeof release.draft === 'boolean'
	);
}

export async function fetchHpmReleases(fetcher: typeof fetch = fetch): Promise<HpmRelease[]> {
	const response = await fetcher(HPM_RELEASES_API, {
		headers: { Accept: 'application/vnd.github+json' },
		cache: 'no-store'
	});

	if (!response.ok) throw new Error(`GitHub releases request failed (${response.status})`);

	const payload: unknown = await response.json();
	if (!Array.isArray(payload)) throw new Error('GitHub returned an invalid releases response');
	return payload.filter(isHpmRelease).filter((release) => !release.draft);
}
