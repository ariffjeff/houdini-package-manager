import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { HoudiniInstall } from '$lib/houdini/types';
import PluginInstallDialog from './PluginInstallDialog.svelte';

const clientMocks = vi.hoisted(() => ({
	runHoudiniPluginAction: vi.fn()
}));

vi.mock('$lib/houdini/client', () => clientMocks);

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

const install: HoudiniInstall = {
	id: 'install:21.0',
	label: 'Houdini 21.0',
	version: '21.0',
	build: '455',
	platform: 'Windows',
	architecture: 'x86_64',
	role: 'Detected by hconfig',
	hfs: 'C:/Program Files/Side Effects Software/Houdini 21.0.455',
	hconfig: 'C:/Program Files/Side Effects Software/Houdini 21.0.455/bin/hconfig.exe',
	userPreferences: 'C:/Users/test/Documents/houdini21.0',
	packageDirectory: 'C:/Users/test/Documents/houdini21.0/packages',
	packageRoots: [],
	packageCount: 0,
	packageFiles: [],
	houdiniPath: [],
	variables: {},
	health: 'ready',
	diagnostics: [],
	scannedAt: '2026-09-06T00:00:00.000Z'
};
const discoveredSource = 'C:/Users/test/Desktop/plugins/ajtools';
const hpmDestination = 'C:/Users/test/Documents/HPM/plugins/houdini-tools';

function renderDialog(onInstall = vi.fn()) {
	return render(PluginInstallDialog, {
		plugin: {
			id: 'github:example/houdini-tools',
			name: 'Houdini Tools',
			packageFile: 'houdini-tools.json'
		},
		versions: [{ value: 'v1.0.0', kind: 'tag' }],
		installs: [install],
		targets: [],
		remoteSourceOptions: [discoveredSource, hpmDestination],
		hpmPluginDestination: hpmDestination,
		installState: 'idle',
		message: '',
		presentation: 'page',
		onClose: vi.fn(),
		onCancel: vi.fn(),
		onInstall
	});
}

describe('PluginInstallDialog.svelte', () => {
	it('opens the HPM folder without selecting its destination or submitting installation', async () => {
		clientMocks.runHoudiniPluginAction.mockResolvedValue({
			message: 'Opened HPM plugin folder.'
		});
		const onInstall = vi.fn();
		renderDialog(onInstall);

		const discoveredRadio = page.getByRole('radio', { name: /Discovered source/ });
		const hpmRadio = page.getByRole('radio', { name: /HPM/ });
		const openButton = page.getByRole('button', { name: 'Open HPM plugin folder' });
		await expect.element(discoveredRadio).toBeChecked();
		await expect.element(hpmRadio).not.toBeChecked();
		await expect.element(openButton).toHaveAttribute('type', 'button');

		await openButton.click();

		expect(clientMocks.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'open-hpm-plugin-folder',
			pluginId: 'github:example/houdini-tools',
			installId: install.id
		});
		await expect.element(discoveredRadio).toBeChecked();
		await expect.element(hpmRadio).not.toBeChecked();
		await expect
			.element(page.getByText('Opened HPM plugin folder.', { exact: true }))
			.not.toBeInTheDocument();
		expect(onInstall).not.toHaveBeenCalled();
	});

	it('surfaces errors when opening the HPM folder fails', async () => {
		clientMocks.runHoudiniPluginAction.mockRejectedValue(new Error('Could not open folder.'));
		renderDialog();

		await page.getByRole('button', { name: 'Open HPM plugin folder' }).click();

		await expect.element(page.getByRole('alert')).toHaveTextContent('Could not open folder.');
	});
});
