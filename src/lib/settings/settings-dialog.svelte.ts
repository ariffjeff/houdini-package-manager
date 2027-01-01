import type { PackageSettings } from '../houdini/workspace';
export const sections = ['Library', 'Configure', 'Activity', 'Updates', 'Local data'] as const;
export type Section = (typeof sections)[number];
export const settingsDialogState = $state({
	open: false,
	filter: '',
	section: 'Library' as Section,
	storage: undefined as PackageSettings | undefined
});

export function openSettingsDialog(section: Section = 'Library', filter = '') {
	settingsDialogState.section = section;
	settingsDialogState.filter = filter;
	settingsDialogState.open = true;
}

export function closeSettingsDialog() {
	settingsDialogState.open = false;
}
