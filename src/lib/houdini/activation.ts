import type { HoudiniInstall } from './types';

export type Build = Pick<HoudiniInstall, 'version' | 'build'>;
export const fullVersion = (install: Build) => install.version + '.' + install.build;
export function matchesScope(install: Build, scope: string) {
	const version = fullVersion(install);
	return version === scope || version.startsWith(scope + '.');
}
export function scopeExpression(scopes: string[]) {
	if (!scopes.length || scopes.some((s) => !/^\d+(?:\.\d+){0,2}$/.test(s)))
		throw Error('Select a valid Houdini version or build.');
	return [...new Set(scopes)].map((s) => "houdini_version == '" + s + "'").join(' or ');
}
export function intersectEnable(rule: unknown, condition: string) {
	if (rule === false) return false;
	if (rule === undefined || rule === true) return condition;
	if (typeof rule === 'string' && rule.trim()) return '(' + rule + ') and (' + condition + ')';
	throw Error(
		'This package uses a conditional map. Edit its enable rule explicitly before switching versions.'
	);
}
export function includeScopes(rule: unknown, scopes: string[]) {
	const condition = scopeExpression(scopes);
	if (rule === undefined || rule === true) return rule;
	if (rule === false) return condition;
	if (typeof rule === 'string' && rule.trim()) return '(' + rule + ') or (' + condition + ')';
	throw Error(
		'This package uses a conditional map. Edit its enable rule explicitly before switching versions.'
	);
}
export function excludeScopes(rule: unknown, scopes: string[]) {
	scopeExpression(scopes);
	return intersectEnable(rule, scopes.map((s) => "houdini_version != '" + s + "'").join(' and '));
}

// Only decide expressions whose inputs are known. Native package diagnostics take
// precedence for installed files. Never execute user expressions as JavaScript.
export function conditionMatches(
	expression: string,
	variables: Record<string, string>
): boolean | undefined {
	const tokens = expression.match(/'[^']*'|==|!=|>=|<=|[()<>]|\$?\w+|[^\s]/g) ?? [];
	let i = 0;
	function atom(): boolean | undefined {
		if (tokens[i] === '(') {
			i++;
			const value = or();
			if (tokens[i++] !== ')') throw Error();
			return value;
		}
		const name = tokens[i++],
			op = tokens[i++],
			rhs = tokens[i++];
		if (!name || !['==', '!=', '>', '<', '>=', '<='].includes(op) || !rhs?.startsWith("'"))
			throw Error();
		const left = variables[name.replace(/^\$/, '')],
			right = rhs.slice(1, -1);
		if (typeof left !== 'string') return undefined;
		let n = left === right ? 0 : left < right ? -1 : 1;
		if (name === 'houdini_version') {
			if (!/^\d+(\.\d+){0,2}$/.test(right) || !/^\d+(\.\d+){1,2}$/.test(left)) return undefined;
			const parts = left.split('.').map(Number);
			n = right.split('.').reduce((acc, s, index) => acc || (parts[index] ?? 0) - Number(s), 0);
		}
		return op === '=='
			? n === 0
			: op === '!='
				? n !== 0
				: op === '>'
					? n > 0
					: op === '<'
						? n < 0
						: op === '>='
							? n >= 0
							: n <= 0;
	}
	function and(): boolean | undefined {
		let v = atom();
		while (tokens[i] === 'and') {
			i++;
			const b = atom();
			v = v === false || b === false ? false : v === true && b === true ? true : undefined;
		}
		return v;
	}
	function or(): boolean | undefined {
		let v = and();
		while (tokens[i] === 'or') {
			i++;
			const b = and();
			v = v === true || b === true ? true : v === false && b === false ? false : undefined;
		}
		return v;
	}
	try {
		const result = or();
		return i === tokens.length ? result : undefined;
	} catch {
		return undefined;
	}
}

export function evaluateEnable(
	value: unknown,
	variables: Record<string, string>
): boolean | undefined {
	if (value === undefined) return true;
	if (typeof value === 'boolean') return value;
	if (typeof value === 'string') return conditionMatches(value, variables);
	if (value && typeof value === 'object' && !Array.isArray(value)) {
		for (const [rule, result] of Object.entries(value)) {
			const applies = conditionMatches(rule, variables);
			if (applies === undefined || typeof result !== 'boolean') return undefined;
			if (applies) return result;
		}
		return true;
	}
	return undefined;
}
