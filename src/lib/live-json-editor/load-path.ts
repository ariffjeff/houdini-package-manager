import { isObject } from '../houdini/package-evaluation.js';
type Config = Record<string, unknown>;
export type LoadPath = {
	key: 'path' | 'hpath' | 'HOUDINI_PATH';
	value: unknown;
	index?: number;
	named?: boolean;
};
export function loadPathEntries(config: Config) {
	const result: LoadPath[] = [];
	for (const key of ['path', 'hpath', 'HOUDINI_PATH'] as const)
		if (Object.hasOwn(config, key)) result.push({ key, value: config[key] });
	const rows = Array.isArray(config.env) ? config.env : [config.env];
	rows.forEach((row, index) => {
		if (!isObject(row)) return;
		if (row.var === 'HOUDINI_PATH')
			result.push({ key: 'HOUDINI_PATH', index, value: row.value, named: true });
		else if (Object.hasOwn(row, 'HOUDINI_PATH'))
			result.push({ key: 'HOUDINI_PATH', index, value: row.HOUDINI_PATH });
	});
	return result;
}
// Keep unrelated env entries and the ordering of variable definitions intact.
export function editLoadPath(
	config: Config,
	entry: LoadPath,
	key: LoadPath['key'],
	value = entry.value
) {
	const next = { ...config };
	const rows = Array.isArray(config.env)
		? [...config.env]
		: config.env === undefined
			? []
			: [config.env];
	if (entry.index !== undefined) {
		const row = { ...rows[entry.index] };
		if (key === entry.key) row[entry.named ? 'value' : 'HOUDINI_PATH'] = value;
		else if (entry.named) {
			delete row.var;
			value = Object.keys(row).length === 1 ? row.value : row;
			rows.splice(entry.index, 1);
		} else delete row.HOUDINI_PATH;
		if (!entry.named || key === entry.key) {
			if (Object.keys(row).length) rows[entry.index] = row;
			else rows.splice(entry.index, 1);
		}
		if (rows.length) next.env = Array.isArray(config.env) ? rows : rows[0];
		else delete next.env;
		if (key !== entry.key) next[key] = value;
	} else {
		delete next[entry.key];
		if (key === 'HOUDINI_PATH' && entry.key !== key) next.env = [...rows, { HOUDINI_PATH: value }];
		else next[key] = value;
	}
	return next;
}
