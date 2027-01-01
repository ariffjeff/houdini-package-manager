import { evaluatePackage } from '../houdini/package-evaluation';
import { inspectPackageConfig } from '../houdini/package-ingester';
import { fullVersion, evaluateEnable } from '../houdini/activation';
import type { HoudiniInstall } from '../houdini/types';
import { runHoudiniPluginAction } from '../houdini/client';
import { diagnose } from '../houdini/package-diagnostics';
export { diagnose, legacyMetadataIssue } from '../houdini/package-diagnostics';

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
