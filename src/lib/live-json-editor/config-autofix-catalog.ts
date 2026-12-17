import type { PackageConfigIssueCode } from '#lib/houdini/types.ts';

export type ConfigAutofixId =
	| 'refresh-hpm-metadata'
	| 'normalize-path-alias-locations'
	| 'restore-source-path'
	| 'resolve-path-alias-conflict'
	| 'replace-deprecated-path'
	| 'enable-path-key'
	| 'fix-json-syntax';

export type ConfigAutofixCatalogEntry = {
	id: ConfigAutofixId;
	label: string;
	issueCodes: readonly PackageConfigIssueCode[];
	hpmIssueKinds?: readonly ('stale-hpm-metadata' | 'invalid-hpm-metadata')[];
};

export const configAutofixCatalog: readonly ConfigAutofixCatalogEntry[] = [
	{
		id: 'refresh-hpm-metadata',
		label: 'Refresh HPM metadata',
		issueCodes: [],
		hpmIssueKinds: ['stale-hpm-metadata', 'invalid-hpm-metadata']
	},
	{
		id: 'normalize-path-alias-locations',
		label: 'Normalize path alias locations',
		issueCodes: ['path-alias-location']
	},
	{
		id: 'restore-source-path',
		label: 'Restore source path from another config',
		issueCodes: []
	},
	{
		id: 'resolve-path-alias-conflict',
		label: 'Fix duplicate path aliases',
		issueCodes: ['path-alias-conflict']
	},
	{
		id: 'replace-deprecated-path',
		label: 'Replace with',
		issueCodes: ['deprecated-path']
	},
	{
		id: 'enable-path-key',
		label: 'Enable Path key',
		issueCodes: ['unrecognized-config']
	},
	{
		id: 'fix-json-syntax',
		label: 'Insert missing comma separators',
		issueCodes: ['invalid-json']
	}
] as const;

export function autofixIdForIssueCode(
	issueCode: PackageConfigIssueCode
): ConfigAutofixId | undefined {
	return configAutofixCatalog.find((entry) => entry.issueCodes.includes(issueCode))?.id;
}
