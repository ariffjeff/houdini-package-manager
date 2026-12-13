import { page } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import AppHeader from './AppHeader.svelte';
import { HPM_STORAGE_KEYS } from './settings/local-storage';

afterEach(() => {
	cleanup();
	localStorage.removeItem(HPM_STORAGE_KEYS.autoCheckHpmUpdates);
});

describe('AppHeader.svelte', () => {
	it('labels the configuration route Configure and links Installs to its route', async () => {
		render(AppHeader, { activeSection: 'configure' });

		const configureLink = page.getByRole('link', { name: 'Configure' });
		const installsLink = page.getByRole('link', { name: 'Installs' });
		await expect.element(configureLink).toHaveAttribute('href', '/configure');
		await expect.element(configureLink).toHaveClass('active');
		await expect.element(installsLink).toHaveAttribute('href', '/installs');
		await expect.element(installsLink).not.toHaveClass('active');
		await expect
			.element(page.getByRole('link', { name: 'Install', exact: true }))
			.not.toBeInTheDocument();
	});

	it('marks the Installs route as active', async () => {
		render(AppHeader, { activeSection: 'installs' });

		await expect.element(page.getByRole('link', { name: 'Installs' })).toHaveClass('active');
	});

	it('links the Developer route', async () => {
		render(AppHeader, { activeSection: 'developer' });

		const developerLink = page.getByRole('link', { name: 'Developer' });
		await expect.element(developerLink).toHaveAttribute('href', '/developer');
		await expect.element(developerLink).toHaveClass('active');
	});

	it('shows the current HPM version and opens the release updater', async () => {
		localStorage.setItem(HPM_STORAGE_KEYS.autoCheckHpmUpdates, 'false');
		render(AppHeader, { activeSection: 'library' });

		const updaterButton = page.getByRole('button', { name: /HPM v/i });
		await expect.element(updaterButton).toBeInTheDocument();
		await updaterButton.click();

		await expect.element(page.getByRole('heading', { name: /Current: v/i })).toBeInTheDocument();
		await expect
			.element(page.getByRole('combobox', { name: 'Available release' }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Close HPM updater' }))
			.toBeInTheDocument();
	});
});
