import { loadPathEntries } from '../live-json-editor/load-path';
import { type evaluatePackage, packageDependencies } from '../houdini/package-evaluation';
import { findConfigErrorRanges } from '../live-json-editor/config-editor';
import { type inspectPackageConfig } from '../houdini/package-ingester';
export const legacyMetadataIssue = 'This file contains legacy HPM metadata. New configs omit it.';
export function diagnose(
	text: string,
	inspection: ReturnType<typeof inspectPackageConfig>,
	result: ReturnType<typeof evaluatePackage>,
	enabled: boolean | undefined,
	variables: Record<string, string>,
	packageNames: string[]
) {
	const list = inspection.issues.map((i) => i.message);
	if (!inspection.config) return list;
	for (const { key, value } of loadPathEntries(inspection.config)) {
		if ((typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length))
			list.push(key + ' is empty. Choose a folder, enter a variable or remove the path.');
	}
	if ('hpm' in inspection.config) list.push(legacyMetadataIssue);
	const refs = findConfigErrorRanges(text, result.variables).filter((r) => r.kind === 'variable');
	for (const ref of refs) list.push(ref.description);
	if (enabled !== false) {
		const known = new Set(packageNames.map((file) => file.replace(/\.json$/i, '').toLowerCase()));
		for (const key of ['requires', 'recommends'] as const)
			for (const dependency of packageDependencies(inspection.config[key], variables)) {
				if (key === 'recommends' && /^houdini_version\s*(?:[<>!=]=?|==)/i.test(dependency.name))
					list.push(
						'Houdini reads “' +
							dependency.name +
							'” as a recommended package name and warns. Use Enable for a version condition. No extra Houdini install is needed.'
					);
				else if (dependency.conditional)
					list.push('Unresolved ' + key + ' condition for ' + dependency.name + '.');
				else if (!known.has(dependency.name.toLowerCase()))
					list.push(
						(key === 'requires' ? 'Required' : 'Recommended') +
							' package ' +
							dependency.name +
							' was not found in the scan.'
					);
			}
	}
	if (result.unknowns.length || enabled === undefined)
		list.push('Some conditions could not be evaluated. Check the compiler build and environment.');
	const build = variables.houdini_version;
	if (build && !/^\d+(\.\d+){1,2}$/.test(build))
		list.push('Use a Houdini series or full build number.');
	return [...new Set(list)];
}
