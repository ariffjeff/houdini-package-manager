import { HPM_STORAGE_KEYS } from './local-storage';
export const filterLabels = {
	overwritten: 'Warning · Variable overwritten',
	ocio: 'OCIO was already loaded',
	versions: 'Recommended packages with Houdini version conditions',
	unknownIdentifier: 'Error · Unknown identifier',
	unsupportedValue: 'Warning · Unsupported value',
	labs: 'SideFX Labs is disabled'
};
export const filterKeys = Object.keys(filterLabels) as (keyof typeof filterLabels)[];
export const defaults = {
	overwritten: true,
	ocio: true,
	versions: true,
	labs: true,
	unknownIdentifier: true,
	unsupportedValue: true
};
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
