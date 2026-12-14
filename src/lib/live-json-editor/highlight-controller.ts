export type ConfigControllerId =
	| 'package-version'
	| 'package-file'
	| 'hpm-metadata'
	| 'plugin-destination'
	| 'manifest-editor'
	| 'install-targets'
	| 'after-install'
	| 'source-path-fix'
	| 'path-alias-location'
	| 'path-alias-conflict'
	| 'deprecated-path'
	| 'undefined-variable'
	| 'manifest-draft-error'
	| 'config-issues'
	| 'package-env'
	| `package-control-${string}`;

export function isConfigControllerId(value: unknown): value is ConfigControllerId {
	return typeof value === 'string';
}
