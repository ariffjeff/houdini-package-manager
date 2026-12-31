import { conditionMatches } from './activation.js';

type Variables = Record<string, string>;
export type PackageRule = {
	minimum?: string;
	maximum?: string;
	excludeMin?: boolean;
	excludeMax?: boolean;
	os?: string;
	compiler?: string;
};
// Only hydrate expressions the builder can round-trip without losing clauses.
export function readTargetRule(value: unknown): PackageRule | undefined {
	if (typeof value !== 'string') return;
	const rule: PackageRule = {};
	for (const clause of value.split(' and ')) {
		const match =
			/^(houdini_version|houdini_os|houdini_platform_build) (==|>=?|<=?) '([^']+)'$/.exec(clause);
		if (!match) return;
		const [, key, op, v] = match;
		if (key === 'houdini_os') {
			if (!['linux', 'windows', 'macos'].includes(v)) return;
			rule.os = v;
		} else if (key === 'houdini_platform_build') rule.compiler = v;
		else if (op === '==') rule.minimum = rule.maximum = v;
		else if (op.startsWith('>')) {
			rule.minimum = v;
			rule.excludeMin = op === '>';
		} else {
			rule.maximum = v;
			rule.excludeMax = op === '<';
		}
	}
	try {
		return targetExpression(rule) === value ? rule : undefined;
	} catch {
		return undefined;
	}
}

export function targetExpression(rule: PackageRule) {
	const { minimum = '', maximum = '', os = '', compiler = '' } = rule;
	const parts: string[] = [];
	for (const version of [minimum, maximum])
		if (version && !/^\d+(?:\.\d+){0,2}$/.test(version))
			throw Error('Enter a major version, series or build, such as 21.0.559.');
	if (minimum && maximum) {
		const lo = minimum.split('.').map(Number),
			hi = maximum.split('.').map(Number);
		const delta = lo.slice(0, hi.length).reduce((n, v, i) => n || v - hi[i], 0);
		if (
			delta > 0 ||
			(delta === 0 &&
				((rule.excludeMin && lo.length <= hi.length) ||
					(rule.excludeMax && hi.length <= lo.length)))
		)
			throw Error('Choose a nonempty version range.');
	}
	if (minimum && minimum === maximum) parts.push("houdini_version == '" + minimum + "'");
	else {
		if (minimum)
			parts.push('houdini_version ' + (rule.excludeMin ? '>' : '>=') + " '" + minimum + "'");
		if (maximum)
			parts.push('houdini_version ' + (rule.excludeMax ? '<' : '<=') + " '" + maximum + "'");
	}
	if (os) parts.push("houdini_os == '" + os + "'");
	if (compiler) {
		if (!/^[a-zA-Z0-9_.-]+$/.test(compiler)) throw Error('Use a compiler build such as gcc.11.2.');
		parts.push("houdini_platform_build == '" + compiler + "'");
	}
	return parts.join(' and ');
}

export function isObject(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}
// Keep an unresolved condition distinct from one that is known to be false.
export function packageDependencies(
	raw: unknown,
	variables: Variables
): { name: string; conditional: boolean }[] {
	if (typeof raw === 'string') return raw.trim() ? [{ name: raw.trim(), conditional: false }] : [];
	if (Array.isArray(raw)) return raw.flatMap((item) => packageDependencies(item, variables));
	if (!isObject(raw)) return [];
	return Object.entries(raw).flatMap(([expression, value]) => {
		const applies = conditionMatches(expression, variables);
		if (applies === false) return [];
		return packageDependencies(value, variables).map((item) => ({
			...item,
			conditional: item.conditional || applies === undefined
		}));
	});
}

export const operationKeys = new Set(['value', 'method', 'process_order']);
export function expandPackageValue(value: string, vars: Variables) {
	let result = value;
	for (let n = 0; n < 8; n++) {
		const next = result
			.replace(/\$\{(\w+)-([^{}]*)\}/g, (_, k, f) => vars[k] ?? f)
			.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)|%([A-Za-z_]\w*)%/g, (m, a, b, c) =>
				Object.hasOwn(vars, a ?? b ?? c) ? vars[a ?? b ?? c] : m
			);
		if (next === result || next.length > 131072) break;
		result = next;
	}
	return result;
}
type Operation = { values: string[]; method?: unknown; order: number };
function operations(
	value: unknown,
	vars: Variables,
	unknowns: Set<string>,
	method?: unknown,
	order = 0
): Operation[] {
	if (Array.isArray(value)) {
		if (value.every((item) => typeof item === 'string')) return [{ values: value, method, order }];
		return value.flatMap((v) => operations(v, vars, unknowns, method, order));
	}
	if (!isObject(value))
		return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
			? [{ values: [String(value)], method, order }]
			: [];
	const op = value.method ?? method;
	const rank = typeof value.process_order === 'number' ? value.process_order : order;
	if ('value' in value) return operations(value.value, vars, unknowns, op, rank);
	return Object.entries(value).flatMap(([expr, entry]) => {
		if (operationKeys.has(expr)) return [];
		const match = conditionMatches(expr, vars);
		if (match === undefined) unknowns.add(expr);
		return match ? operations(entry, vars, unknowns, op, rank) : [];
	});
}

export function evaluatePackage(
	config: Record<string, unknown>,
	context: Variables,
	delimiter = context.houdini_os === 'windows' ? ';' : ':'
) {
	const variables = { ...context };
	const unknowns = new Set<string>();
	const env: Record<string, string[]> = Object.create(null);
	function values(raw: unknown, prior: string[] = [], method?: unknown, expand = true) {
		const ops = operations(raw, variables, unknowns, method).sort((a, b) => a.order - b.order);
		for (const op of ops) {
			const entries = expand ? op.values.map((v) => expandPackageValue(v, variables)) : op.values;
			prior =
				op.method === 'replace'
					? entries
					: op.method === 'append'
						? [...prior, ...entries]
						: [...entries, ...prior];
		}
		return prior;
	}
	for (const row of Array.isArray(config.env) ? config.env : [config.env]) {
		if (!isObject(row)) continue;
		const named = typeof row.var === 'string';
		for (const [name, raw] of Object.entries(named ? { [String(row.var)]: row.value } : row)) {
			const result = values(raw, env[name], named ? row.method : undefined);
			if (!result.length) continue;
			env[name] = result;
			variables[name] = result.join(delimiter);
		}
	}
	const rawPaths = ['path', 'hpath', 'HOUDINI_PATH'].flatMap((key) =>
		values(config[key], [], undefined, false)
	);
	for (const name of ['HOUDINI_PATH', 'HOUDINI_OTLSCAN_PATH', 'HOUDINI_TOOLBAR_PATH'])
		rawPaths.push(...(env[name] ?? []));
	return {
		variables,
		rawPaths,
		paths: rawPaths.map((p) => expandPackageValue(p, variables)),
		unknowns: [...unknowns]
	};
}
