export const houdiniPredefinedVariableNames = [
	'HOUDINI_USER_PREF_DIR',
	'HOUDINI_PACKAGE_DIR',
	'HOUDINI_PACKAGE_PATH',
	'HFS',
	'HSITE',
	'HOUDINI_PATH'
] as const;

export function isHoudiniPredefinedVariable(name: string): boolean {
	return (houdiniPredefinedVariableNames as readonly string[]).includes(name);
}
