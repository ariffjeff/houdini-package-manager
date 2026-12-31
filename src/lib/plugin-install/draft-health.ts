import { loadPathEntries } from '../live-json-editor/load-path';
import { evaluatePackage, packageDependencies } from '../houdini/package-evaluation';
import { findConfigErrorRanges } from '../live-json-editor/config-editor';
import { inspectPackageConfig } from '../houdini/package-ingester';
import { fullVersion, evaluateEnable } from '../houdini/activation';
import type { HoudiniInstall } from '../houdini/types';
import { runHoudiniPluginAction } from '../houdini/client';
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

export async function draftIssues(
	draft: { text: string; source?: string; revision?: unknown },
	install: HoudiniInstall | undefined,
	names: string[],
	live?: { messages: string[]; checking: boolean }
) {
	if (live && !live.checking) return live.messages;
	const { text, source } = draft;
	const inspection = inspectPackageConfig(text);
	const variables = {
		...install?.variables,
		HOUDINI_PACKAGE_PATH:
			source?.replaceAll('\\', '/').split('/').slice(0, -1).join('/') ||
			install?.packageDirectory?.replaceAll('\\', '/') ||
			'$HOUDINI_PACKAGE_PATH',
		houdini_version: install ? fullVersion(install) : '',
		houdini_os: install?.platform?.toLowerCase() || 'windows'
	};
	const result = evaluatePackage(inspection.config ?? {}, variables);
	const messages = live
		? [...live.messages]
		: diagnose(
				text,
				inspection,
				result,
				evaluateEnable(inspection.config?.enable, variables),
				variables,
				install?.packageFiles ?? names
			);
	if (install && (live?.checking || result.paths.length) && !draft.revision && inspection.config) {
		try {
			const check = await runHoudiniPluginAction({
				action: 'validate-config-paths',
				installId: install.id,
				configText: text
			});
			for (const path of check.missingPaths ?? []) messages.push('Missing folder · ' + path);
		} catch {
			messages.push('Path check unavailable. Verify the folders before applying.');
		}
	}
	return messages;
}
