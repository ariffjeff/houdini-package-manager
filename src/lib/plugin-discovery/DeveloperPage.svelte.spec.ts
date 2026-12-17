import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { HoudiniDiscoveryResponse, HoudiniInstall } from '#lib/houdini/types.ts';
import DeveloperPage from './DeveloperPage.svelte';

const mocks = vi.hoisted(() => ({
	fetchHoudiniDiscovery: vi.fn(),
	fetchHoudiniDiscoverySnapshot: vi.fn(),
	runHoudiniPluginAction: vi.fn(),
	preflightPluginDestination: vi.fn()
}));

vi.mock('#lib/houdini/client.ts', () => ({
	fetchHoudiniDiscovery: mocks.fetchHoudiniDiscovery,
	fetchHoudiniDiscoverySnapshot: mocks.fetchHoudiniDiscoverySnapshot,
	runHoudiniPluginAction: mocks.runHoudiniPluginAction,
	preflightPluginDestination: mocks.preflightPluginDestination
}));

const install: HoudiniInstall = {
	id: 'install:21.0',
	label: 'Houdini 21.0',
	version: '21.0',
	build: '455',
	platform: 'Windows',
	architecture: 'x86_64',
	role: 'Detected by hconfig',
	hfs: 'C:/Houdini',
	hconfig: 'C:/Houdini/bin/hconfig.exe',
	userPreferences: 'C:/Users/test/Documents/houdini21.0',
	packageDirectory: 'C:/Users/test/Documents/houdini21.0/packages',
	packageRoots: [],
	packageCount: 0,
	packageFiles: [],
	houdiniPath: [],
	variables: {},
	health: 'ready',
	diagnostics: [],
	scannedAt: '2026-10-04T00:00:00.000Z'
};

const install22: HoudiniInstall = {
	...install,
	id: 'install:22.0',
	label: 'Houdini 22.0',
	version: '22.0',
	build: '100',
	userPreferences: 'C:/Users/test/Documents/houdini22.0',
	packageDirectory: 'C:/Users/test/Documents/houdini22.0/packages'
};

const discovery = {
	installs: [install, install22],
	plugins: [],
	targets: [],
	scannedAt: '2026-10-04T00:00:00.000Z',
	stageScannedAt: { installs: null, plugins: null, git: null },
	gitSyncedAt: null,
	gitSyncedPluginIds: [],
	persistedAt: null,
	source: 'live',
	diagnostics: []
} as HoudiniDiscoveryResponse;

beforeEach(() => {
	mocks.fetchHoudiniDiscovery.mockResolvedValue(discovery);
	mocks.fetchHoudiniDiscoverySnapshot.mockResolvedValue(discovery);
	mocks.runHoudiniPluginAction.mockReset();
});

afterEach(() => {
	cleanup();
});

describe('DeveloperPage.svelte', () => {
	it('creates a package config draft and saves it through the bounded developer action', async () => {
		mocks.runHoudiniPluginAction.mockResolvedValue({
			message: 'Saved MyPlugin.json to the Houdini 21.0 user package directory.',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MyPlugin.json'
		});
		render(DeveloperPage);

		await expect.element(page.getByText('Loading Houdini installs...')).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('combobox', { name: 'Houdini install' }))
			.toHaveValue('install:21.0');
		await page.getByRole('button', { name: 'Create draft' }).click();
		await page.getByRole('textbox', { name: 'Local plugin source' }).fill('C:/Plugins/MyPlugin');
		await page.getByRole('button', { name: 'Save package config' }).click();

		expect(mocks.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'update-developer-config',
			installId: 'install:21.0',
			packageFile: 'MyPlugin.json',
			configText: '{\n  "enable": true,\n  "hpath": "C:/Plugins/MyPlugin"\n}'
		});
		await expect
			.element(page.getByText(/Saved MyPlugin.json to the Houdini 21.0 user package directory/i))
			.toBeInTheDocument();
	});

	it('loads an existing developer package config into the reused preview', async () => {
		mocks.runHoudiniPluginAction.mockResolvedValue({
			message: 'Loaded developer package config ExistingPlugin.json.',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/ExistingPlugin.json',
			config: {
				hpath: 'C:/Plugins/ExistingPlugin',
				enable: true
			}
		});
		render(DeveloperPage);

		await page
			.getByRole('textbox', { name: 'Package manifest filename' })
			.fill('ExistingPlugin.json');
		await page.getByRole('button', { name: 'Load existing' }).click();

		await expect
			.element(page.getByRole('textbox', { name: 'Local plugin source' }))
			.toHaveValue('C:/Plugins/ExistingPlugin');
		await expect
			.element(page.getByText('"hpath": "C:/Plugins/ExistingPlugin"'))
			.toBeInTheDocument();
	});

	it('opens the selected Houdini install user package folder', async () => {
		mocks.runHoudiniPluginAction.mockResolvedValue({
			message: 'Opened packages.'
		});
		render(DeveloperPage);

		await page.getByRole('button', { name: 'Open package folder' }).click();

		expect(mocks.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'open-path',
			installId: 'install:21.0',
			path: 'C:/Users/test/Documents/houdini21.0/packages'
		});
		await expect.element(page.getByText('Opened packages.')).toBeInTheDocument();
	});

	it('adds a Houdini major-version compatibility expression to the package config', async () => {
		render(DeveloperPage);

		await expect.element(page.getByText('Loading Houdini installs...')).not.toBeInTheDocument();
		await page.getByRole('button', { name: 'Create draft' }).click();
		await page.getByRole('button', { name: 'This major' }).click();

		await expect
			.element(page.getByText('Updated the package enable expression.', { exact: true }))
			.toBeInTheDocument();
		expect(document.body.textContent).toContain("houdini_version >= '21.0'");
	});

	it('targets multiple Houdini install versions and restores default loading for all builds', async () => {
		render(DeveloperPage);

		await page.getByRole('button', { name: 'Create draft' }).click();
		await page.getByRole('radio', { name: 'Multiple installs' }).click();
		await page.getByRole('checkbox', { name: /Houdini 22.0/ }).click();
		await page.getByRole('button', { name: 'Apply selected versions' }).click();

		expect(document.body.textContent).toContain("houdini_version == '21.0'");
		expect(document.body.textContent).toContain("houdini_version == '22.0'");

		await page.getByRole('radio', { name: 'All builds' }).click();
		expect(document.body.textContent).not.toContain('"enable"');
	});
});
