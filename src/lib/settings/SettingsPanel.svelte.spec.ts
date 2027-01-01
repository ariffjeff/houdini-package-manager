import { page } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { libraryNavigationState } from '#lib/library-state.svelte.ts';
import { activityHistoryState } from '#lib/activity/activity-history.svelte.ts';
import { HPM_STORAGE_KEYS } from './local-storage';
import SettingsPanel from './SettingsPanel.svelte';

afterEach(() => {
	cleanup();
	localStorage.removeItem(HPM_STORAGE_KEYS.hconfigFilters);
	localStorage.removeItem(HPM_STORAGE_KEYS.defaultLibraryView);
	localStorage.removeItem('hpm:activity-history');
	localStorage.removeItem('hpm:activity-settings');
	activityHistoryState.events = [];
	activityHistoryState.initialized = false;
	libraryNavigationState.view = 'map';
});

describe('SettingsPanel default library view', () => {
	it('persists the selected preference on save without changing the live view', async () => {
		localStorage.setItem(HPM_STORAGE_KEYS.defaultLibraryView, 'map');
		libraryNavigationState.view = 'map';
		render(SettingsPanel);

		const mapOption = page.getByRole('radio', { name: 'Map' });
		const tableOption = page.getByRole('radio', { name: 'Table' });
		const saveButton = page.getByRole('button', { name: 'Save changes' });

		await expect.element(mapOption).toBeChecked();
		await tableOption.click();

		await expect.element(saveButton).toBeEnabled();
		expect(localStorage.getItem(HPM_STORAGE_KEYS.defaultLibraryView)).toBe('map');
		expect(libraryNavigationState.view).toBe('map');

		await saveButton.click();

		expect(localStorage.getItem(HPM_STORAGE_KEYS.defaultLibraryView)).toBe('table');
		expect(libraryNavigationState.view).toBe('map');
		expect(activityHistoryState.events).toHaveLength(1);
		expect(activityHistoryState.events[0]).toMatchObject({
			kind: 'config',
			status: 'success',
			title: 'Settings saved',
			detail: 'Default library view set to table'
		});
	});

	it('reverts an unsaved preference draft', async () => {
		render(SettingsPanel);

		const tableOption = page.getByRole('radio', { name: 'Table' });
		const revertButton = page.getByRole('button', { name: 'Revert changes' });
		const saveButton = page.getByRole('button', { name: 'Save changes' });

		await tableOption.click();
		await revertButton.click();

		await expect.element(page.getByRole('radio', { name: 'Map' })).toBeChecked();
		await expect.element(saveButton).toBeDisabled();
		expect(localStorage.getItem(HPM_STORAGE_KEYS.defaultLibraryView)).toBeNull();
	});
});

describe('SettingsPanel history retention', () => {
	it('records the retention change when settings are saved', async () => {
		render(SettingsPanel);

		await page.getByRole('button', { name: 'Activity' }).click();
		await page.getByRole('button', { name: /Edit history retention/ }).click();
		const input = page.getByRole('spinbutton', { name: 'Events to retain' });
		await input.fill('25');
		await page.getByRole('button', { name: 'Save changes' }).click();

		expect(activityHistoryState.events).toHaveLength(1);
		expect(activityHistoryState.events[0]).toMatchObject({
			kind: 'config',
			status: 'success',
			title: 'Settings saved',
			detail: 'Activity history retention set to 25 events'
		});
	});
});

describe('SettingsPanel HPM updates', () => {
	it('shows manual update instructions', async () => {
		render(SettingsPanel);

		await page.getByRole('button', { name: 'Updates' }).click();
		await expect
			.element(page.getByText(/Open the HPM version menu and choose Check for updates/))
			.toBeInTheDocument();
	});
});

it('defaults to excluding all diagnostic categories and saves or reverts changes', async () => {
	render(SettingsPanel);
	const ocio = page.getByRole('checkbox', { name: /OCIO/ });
	await expect.element(ocio).not.toBeChecked();
	await expect.element(page.getByRole('checkbox', { name: /SideFX Labs/ })).not.toBeChecked();
	await expect
		.element(page.getByRole('checkbox', { name: /Houdini version conditions/ }))
		.not.toBeChecked();
	await expect
		.element(page.getByRole('checkbox', { name: /Unknown identifier/ }))
		.not.toBeChecked();
	await expect.element(page.getByRole('checkbox', { name: /Unsupported value/ })).not.toBeChecked();
	await ocio.click();
	await page.getByRole('button', { name: 'Revert changes' }).click();
	await expect.element(ocio).not.toBeChecked();
	await ocio.click();
	await page.getByRole('button', { name: 'Save changes' }).click();
	expect(JSON.parse(localStorage.getItem(HPM_STORAGE_KEYS.hconfigFilters)!)).toEqual({
		ocio: false,
		versions: true,
		labs: true,
		unknownIdentifier: true,
		unsupportedValue: true,
		overwritten: true
	});
	cleanup();
	render(SettingsPanel);
	await expect.element(ocio).toBeChecked();
});

it('filters the Library section for the hconfig shortcut and allows clearing the search', async () => {
	render(SettingsPanel, { initialFilter: 'hconfig' });
	const search = page.getByRole('searchbox', { name: 'Filter settings' });
	await expect.element(search).toHaveValue('hconfig');
	const view = page.getByText('Library view', { exact: true });
	await expect.element(view).toBeVisible();
	expect(view.element().closest('section')).toHaveClass('dimmed');
	await expect.element(page.getByRole('checkbox', { name: /OCIO/ })).toBeVisible();
	await page.getByRole('button', { name: 'Clear filter' }).click();
	await expect.element(search).toHaveValue('');
	expect(view.element().closest('section')).not.toHaveClass('dimmed');
	await expect.element(page.getByText('Library view', { exact: true })).toBeVisible();
});
