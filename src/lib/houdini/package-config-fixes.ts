export type PackagePathAlias = 'hpath' | 'HOUDINI_PATH';

export type PackagePathAliasLocationIssue = {
	hpath: boolean;
	houdiniPath: boolean;
};

export type PackagePathAliasConflict = {
	hpathUsedAsVariable: boolean;
	houdiniPathUsedAsVariable: boolean;
};

export type PackageConfigFixPlan = {
	hpath?: string;
	destinationOverride?: string;
	pathAlias?: PackagePathAlias;
	writeHpath?: boolean;
	preserveVersion?: boolean;
	migrateLegacyPath?: boolean;
	preservePathAliases?: boolean;
	keepPathAlias?: PackagePathAlias;
	replacePathAlias?: PackagePathAlias;
};

export function findPathAliasLocationIssue(
	value: Record<string, unknown>
): PackagePathAliasLocationIssue | null {
	const issue = { hpath: false, houdiniPath: false };

	function visit(entry: unknown, isRoot = false, isEnvObject = false): void {
		if (Array.isArray(entry)) {
			for (const child of entry) visit(child, false, isEnvObject);
			return;
		}
		if (!isRecord(entry)) return;

		for (const [key, child] of Object.entries(entry)) {
			if (key === 'hpath' && !isRoot) issue.hpath = true;
			if (key === 'HOUDINI_PATH' && !isEnvObject) issue.houdiniPath = true;
			if (key === 'env' && Array.isArray(child)) {
				for (const envEntry of child) visit(envEntry, false, true);
			} else {
				visit(child);
			}
		}
	}

	visit(value, true);
	return issue.hpath || issue.houdiniPath ? issue : null;
}

export function findPathAliasConflict(
	value: Record<string, unknown>
): PackagePathAliasConflict | null {
	if (!hasJsonKey(value, 'hpath') || !hasJsonKey(value, 'HOUDINI_PATH')) return null;

	const references = new Set<string>();
	collectVariableReferences(value, references);
	return {
		hpathUsedAsVariable: references.has('hpath'),
		houdiniPathUsedAsVariable: references.has('HOUDINI_PATH')
	};
}

export function applyPackageConfigFixes(
	config: Record<string, unknown>,
	plan: PackageConfigFixPlan
): Record<string, unknown> {
	const packageValue = cloneJsonRecord(config);
	if (plan.preserveVersion !== true) delete packageValue.version;
	const shouldWriteHpath = plan.writeHpath !== false;
	const targetAlias = plan.pathAlias ?? 'hpath';
	const preserveLegacyPath =
		plan.destinationOverride !== undefined &&
		Object.prototype.hasOwnProperty.call(packageValue, 'path') &&
		plan.migrateLegacyPath !== true;
	if (preserveLegacyPath) {
		const currentPath = packageValue.path;
		if (
			typeof currentPath !== 'string' ||
			!replaceExactPathVariableDefinition(packageValue, currentPath, plan.destinationOverride)
		) {
			packageValue.path = plan.destinationOverride;
		}
	}

	if (plan.migrateLegacyPath !== false) {
		rewritePackageVariableReferences(packageValue, 'path', targetAlias);
		if (targetAlias === 'hpath' && Object.prototype.hasOwnProperty.call(packageValue, 'path')) {
			replaceRootJsonKey(packageValue, 'path', 'hpath');
		} else {
			delete packageValue.path;
		}
	}

	if (preserveLegacyPath) {
		return packageValue;
	} else if (plan.replacePathAlias) {
		const replacedAlias = oppositePathAlias(plan.replacePathAlias);
		rewritePackageVariableReferences(packageValue, replacedAlias, plan.replacePathAlias);
		removePackageVariable(packageValue, replacedAlias);
		if (shouldWriteHpath) setPathAlias(packageValue, plan.replacePathAlias, plan.hpath);
	} else if (plan.preservePathAliases) {
		if (shouldWriteHpath) setPathAlias(packageValue, targetAlias, plan.hpath);
	} else if (plan.keepPathAlias) {
		removePackageVariable(packageValue, oppositePathAlias(plan.keepPathAlias));
		if (shouldWriteHpath) setPathAlias(packageValue, plan.keepPathAlias, plan.hpath);
	} else if (shouldWriteHpath) {
		removePackageVariable(packageValue, oppositePathAlias(targetAlias));
		setPathAlias(packageValue, targetAlias, plan.hpath);
	}

	return packageValue;
}

function oppositePathAlias(alias: PackagePathAlias): PackagePathAlias {
	return alias === 'hpath' ? 'HOUDINI_PATH' : 'hpath';
}

function replaceExactPathVariableDefinition(
	packageValue: Record<string, unknown>,
	pathValue: unknown,
	replacement: string | undefined
): boolean {
	if (typeof replacement !== 'string') return false;
	const exactPathValue =
		typeof pathValue === 'string'
			? pathValue
			: Array.isArray(pathValue) && pathValue.length === 1 && typeof pathValue[0] === 'string'
				? pathValue[0]
				: '';
	const variableMatch = exactPathValue.match(
		/^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})$/
	);
	const variableName = variableMatch?.[1] ?? variableMatch?.[2];
	if (!variableName) return false;

	const normalizedReplacement = replacement.replace(/\\/g, '/');
	if (normalizedReplacement === exactPathValue) return false;
	let replaced = false;

	if (Object.prototype.hasOwnProperty.call(packageValue, variableName)) {
		packageValue[variableName] = normalizedReplacement;
		replaced = true;
	}

	if (Array.isArray(packageValue.env)) {
		for (const entry of packageValue.env) {
			if (!isRecord(entry)) continue;
			if (entry.var === variableName && 'value' in entry) {
				entry.value = normalizedReplacement;
				replaced = true;
			}
			if (Object.prototype.hasOwnProperty.call(entry, variableName)) {
				entry[variableName] = normalizedReplacement;
				replaced = true;
			}
		}
	} else if (isRecord(packageValue.env)) {
		if (Object.prototype.hasOwnProperty.call(packageValue.env, variableName)) {
			packageValue.env[variableName] = normalizedReplacement;
			replaced = true;
		}
	}

	return replaced;
}

function findPathAliasValue(
	packageValue: Record<string, unknown>,
	alias: PackagePathAlias
): unknown {
	if (Object.prototype.hasOwnProperty.call(packageValue, alias)) {
		return packageValue[alias];
	}
	if (Array.isArray(packageValue.env)) {
		for (const entry of packageValue.env) {
			if (isRecord(entry) && Object.prototype.hasOwnProperty.call(entry, alias)) {
				return entry[alias];
			}
		}
	} else if (
		isRecord(packageValue.env) &&
		Object.prototype.hasOwnProperty.call(packageValue.env, alias)
	) {
		return packageValue.env[alias];
	}
	return findJsonString(packageValue, alias);
}

function setPathAlias(
	packageValue: Record<string, unknown>,
	alias: PackagePathAlias,
	hpath: string | undefined
): void {
	const value = typeof hpath === 'string' ? hpath.trim() : findJsonString(packageValue, alias);
	if (!value) return;
	const currentValue = findPathAliasValue(packageValue, alias);
	if (
		typeof hpath === 'string' &&
		replaceExactPathVariableDefinition(packageValue, currentValue, hpath)
	) {
		return;
	}
	if (alias === 'HOUDINI_PATH') {
		removeJsonKey(packageValue, alias);
		const env = Array.isArray(packageValue.env)
			? packageValue.env.filter(isRecord)
			: isRecord(packageValue.env)
				? [packageValue.env]
				: [];
		if (!env.length) env.push({});
		env[0][alias] = value;
		packageValue.env = env;
	} else {
		removeNestedJsonKey(packageValue, alias);
		packageValue[alias] = value;
	}
}

function replaceRootJsonKey(packageValue: Record<string, unknown>, from: string, to: string): void {
	const entries = Object.entries(packageValue).map(
		([key, value]) => [key === from ? to : key, value] as const
	);
	const filteredEntries = entries.filter(
		([key], index) => key !== to || entries.findIndex(([entryKey]) => entryKey === to) === index
	);
	for (const key of Object.keys(packageValue)) delete packageValue[key];
	Object.assign(packageValue, Object.fromEntries(filteredEntries));
}

function findJsonString(value: unknown, key: string): string | undefined {
	if (Array.isArray(value)) {
		for (const entry of value) {
			const found = findJsonString(entry, key);
			if (found !== undefined) return found;
		}
		return undefined;
	}
	if (!isRecord(value)) return undefined;
	if (typeof value[key] === 'string') return value[key];
	for (const entry of Object.values(value)) {
		const found = findJsonString(entry, key);
		if (found !== undefined) return found;
	}
	return undefined;
}

function removePackageVariable(packageValue: Record<string, unknown>, key: string): void {
	removeJsonKey(packageValue, key);
	if (Array.isArray(packageValue.env)) {
		packageValue.env = packageValue.env.filter(
			(entry) => !isRecord(entry) || Object.keys(entry).length > 0
		);
	}
}

function rewritePackageVariableReferences(
	packageValue: Record<string, unknown>,
	from: string,
	to: PackagePathAlias
): void {
	const reference = new RegExp(`\\$${from}(?![A-Za-z0-9_])`, 'g');
	rewriteJsonStrings(packageValue, reference, `$${to}`);
}

function hasJsonKey(value: unknown, key: string): boolean {
	if (Array.isArray(value)) return value.some((entry) => hasJsonKey(entry, key));
	if (!isRecord(value)) return false;
	return (
		Object.prototype.hasOwnProperty.call(value, key) ||
		Object.values(value).some((entry) => hasJsonKey(entry, key))
	);
}

function collectVariableReferences(value: unknown, references: Set<string>): void {
	if (typeof value === 'string') {
		for (const match of value.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) {
			references.add(match[1]);
		}
		return;
	}
	if (Array.isArray(value)) {
		for (const entry of value) collectVariableReferences(entry, references);
		return;
	}
	if (!isRecord(value)) return;
	for (const entry of Object.values(value)) collectVariableReferences(entry, references);
}

function rewriteJsonStrings(value: unknown, pattern: RegExp, replacement: string): void {
	if (Array.isArray(value)) {
		for (let index = 0; index < value.length; index += 1) {
			if (typeof value[index] === 'string')
				value[index] = value[index].replace(pattern, replacement);
			else rewriteJsonStrings(value[index], pattern, replacement);
		}
		return;
	}
	if (!isRecord(value)) return;
	for (const [key, entry] of Object.entries(value)) {
		if (typeof entry === 'string') value[key] = entry.replace(pattern, replacement);
		else rewriteJsonStrings(entry, pattern, replacement);
	}
}

function removeJsonKey(value: unknown, key: string): void {
	if (Array.isArray(value)) {
		for (const entry of value) removeJsonKey(entry, key);
		return;
	}
	if (!isRecord(value)) return;

	delete value[key];
	for (const entry of Object.values(value)) removeJsonKey(entry, key);
}

function removeNestedJsonKey(value: unknown, key: string): void {
	removeNestedJsonKeyAtDepth(value, key, true);
}

function removeNestedJsonKeyAtDepth(value: unknown, key: string, isRoot: boolean): void {
	if (Array.isArray(value)) {
		for (const entry of value) removeNestedJsonKeyAtDepth(entry, key, false);
		return;
	}
	if (!isRecord(value)) return;

	for (const [entryKey, entry] of Object.entries(value)) {
		if (entryKey === key && !isRoot) delete value[entryKey];
		else removeNestedJsonKeyAtDepth(entry, key, false);
	}
}

function cloneJsonRecord(value: Record<string, unknown>): Record<string, unknown> {
	return cloneJsonValue(value) as Record<string, unknown>;
}

function cloneJsonValue(value: unknown): unknown {
	if (Array.isArray(value)) return value.map((entry) => cloneJsonValue(entry));
	if (!isRecord(value)) return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, entry]) => [key, cloneJsonValue(entry)])
	);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
