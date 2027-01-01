import { HPM_STORAGE_KEYS } from './local-storage';
export const filterLabels = {
	ocio: 'OCIO is already loaded',
	versions: 'Recommended Houdini version rules that no installed build matches',
	labs: 'SideFX Labs is marked as disabled'
};
export const filterKeys = Object.keys(filterLabels) as (keyof typeof filterLabels)[];
const defaults = { ocio: true, versions: true, labs: true };
export const hconfigFilters = $state({ ...defaults });
export function loadHconfigFilters() {
	const next = { ...defaults };
	try {
		const raw = JSON.parse(localStorage.getItem(HPM_STORAGE_KEYS.hconfigFilters) ?? 'null');
		for (const key of filterKeys) if (typeof raw?.[key] === 'boolean') next[key] = raw[key];
	} catch {
		// Fall back to defaults if the saved settings are unreadable.
	}
	Object.assign(hconfigFilters, next);
}
export function saveHconfigFilters(filters: typeof defaults) {
	localStorage.setItem(HPM_STORAGE_KEYS.hconfigFilters, JSON.stringify(filters));
	Object.assign(hconfigFilters, filters);
}
