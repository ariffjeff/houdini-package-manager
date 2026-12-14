import { page } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { libraryNavigationState } from '#lib/library-state.svelte.ts';
import { HPM_STORAGE_KEYS } from './local-storage';
import SettingsPanel from './SettingsPanel.svelte';

afterEach(() => {
	cleanup();
	localStorage.removeItem(HPM_STORAGE_KEYS.defaultLibraryView);
	localStorage.removeItem(HPM_STORAGE_KEYS.autoCheckHpmUpdates);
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

describe('SettingsPanel HPM updates', () => {
	it('persists automatic update checks only after save', async () => {
		render(SettingsPanel);

		const toggle = page.getByRole('checkbox', { name: 'Check automatically' });
		const saveButton = page.getByRole('button', { name: 'Save changes' });

		await expect.element(toggle).toBeChecked();
		await toggle.click();
		await expect.element(saveButton).toBeEnabled();
		expect(localStorage.getItem(HPM_STORAGE_KEYS.autoCheckHpmUpdates)).toBeNull();

		await saveButton.click();

		expect(localStorage.getItem(HPM_STORAGE_KEYS.autoCheckHpmUpdates)).toBe('false');
	});
});
