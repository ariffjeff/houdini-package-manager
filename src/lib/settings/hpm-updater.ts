import packageJson from '../../../package.json';

export const HPM_RELEASES_API =
	'https://api.github.com/repos/ariffjeff/houdini-package-manager/releases?per_page=100';
export const HPM_REPO_RELEASES_URL =
	'https://github.com/ariffjeff/houdini-package-manager/releases';

export const CURRENT_HPM_VERSION = packageJson.version;

export type HpmRelease = {
	id: number;
	tag_name: string;
	name: string | null;
	body: string | null;
	html_url: string;
	prerelease: boolean;
	draft: boolean;
	published_at: string | null;
};

export function readAutoCheckHpmUpdates(storage: Pick<Storage, 'getItem'>): boolean {
	try {
		return storage.getItem('hpm:auto-check-updates') !== 'false';
	} catch {
		return true;
	}
}

export function persistAutoCheckHpmUpdates(
	storage: Pick<Storage, 'setItem'>,
	enabled: boolean
): boolean {
	try {
		storage.setItem('hpm:auto-check-updates', enabled ? 'true' : 'false');
	} catch {
		// Settings remain usable when browser storage is unavailable.
	}

	return enabled;
}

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
