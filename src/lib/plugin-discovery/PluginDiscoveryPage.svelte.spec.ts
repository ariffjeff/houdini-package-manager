import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { HoudiniDiscoveryResponse, HoudiniInstall } from '$lib/houdini/types';
import { cancelInstallJob, installJobsState } from '$lib/plugin-install/install-jobs.svelte';
import type { PluginDiscoveryCandidate } from './types';
import { pluginDiscoveryState } from './discovery-state.svelte';
import PluginDiscoveryPage from './PluginDiscoveryPage.svelte';

const mocks = vi.hoisted(() => ({
	fetchHoudiniDiscovery: vi.fn(),
	fetchHoudiniDiscoverySnapshot: vi.fn(),
	installHoudiniPlugin: vi.fn(),
	runHoudiniPluginAction: vi.fn(),
	goto: vi.fn()
}));

vi.mock('$lib/houdini/client', () => ({
	fetchHoudiniDiscovery: mocks.fetchHoudiniDiscovery,
	fetchHoudiniDiscoverySnapshot: mocks.fetchHoudiniDiscoverySnapshot,
	installHoudiniPlugin: mocks.installHoudiniPlugin,
	runHoudiniPluginAction: mocks.runHoudiniPluginAction
}));

vi.mock('$app/navigation', () => ({ goto: mocks.goto }));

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
	scannedAt: '2026-10-04T00:00:00.000Z'
};

const discovery = {
	installs: [install],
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

function candidate(name: string, repository: string): PluginDiscoveryCandidate {
	const packageFile = `${repository}.json`;
	return {
		id: `github:example/${repository}`,
		source: 'github',
		name,
		description: '',
		author: '',
		license: '',
		repositoryUrl: `https://github.com/example/${repository}`,
		owner: 'example',
		repository,
		defaultBranch: 'main',
		versions: [{ value: 'v1.0.0', kind: 'tag' }],
		packageFile,
		packageFiles: [packageFile],
		manifestPreflight: {
			[packageFile]: {
				content: '{"hpath":"C:/HPM/plugins/demo"}',
				recognized: true,
				fatal: false,
				issues: []
			}
		},
		manifestSource: 'repository',
		warnings: [],
		tags: []
	};
}

afterEach(() => {
	for (const job of installJobsState.jobs) {
		if (job.status === 'working') cancelInstallJob(job.id);
	}
	cleanup();
	installJobsState.jobs = [];
	pluginDiscoveryState.installQueue = [];
	pluginDiscoveryState.activeInstallKey = '';
	pluginDiscoveryState.installCandidate = null;
	pluginDiscoveryState.installDialogOpen = false;
	pluginDiscoveryState.installState = 'idle';
	pluginDiscoveryState.installMessage = '';
	localStorage.removeItem('houdini-package-manager.install-queue');
	vi.clearAllMocks();
});

describe('PluginDiscoveryPage.svelte install handoff', () => {
	beforeEach(() => {
		mocks.fetchHoudiniDiscoverySnapshot.mockResolvedValue(discovery);
		mocks.fetchHoudiniDiscovery.mockResolvedValue(discovery);
		mocks.installHoudiniPlugin.mockImplementation(
			(_request: unknown, signal: AbortSignal) =>
				new Promise((_resolve, reject) => {
					signal.addEventListener(
						'abort',
						() => reject(new DOMException('Cancelled.', 'AbortError')),
						{ once: true }
					);
				})
		);
	});

	it('clears only the submitted configuration, creates a job, and navigates to Installs', async () => {
		const submitted = candidate('Demo Plugin', 'demo');
		const staged = candidate('Staged Plugin', 'staged');
		pluginDiscoveryState.installQueue = [submitted, staged];
		pluginDiscoveryState.activeInstallKey = `${submitted.repositoryUrl}::${submitted.packageFile}`;
		pluginDiscoveryState.installCandidate = submitted;
		pluginDiscoveryState.installDialogOpen = true;

		render(PluginDiscoveryPage, { mode: 'install' });

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		const installButton = page.getByRole('button', { name: 'Install plugin' });
		await expect.element(installButton).toBeEnabled();
		await installButton.click();

		expect(pluginDiscoveryState.installQueue).toEqual([staged]);
		expect(pluginDiscoveryState.installCandidate).toEqual(staged);
		expect(pluginDiscoveryState.activeInstallKey).toBe(
			`${staged.repositoryUrl}::${staged.packageFile}`
		);
		expect(installJobsState.jobs).toHaveLength(1);
		expect(installJobsState.jobs[0]).toMatchObject({
			pluginName: 'Demo Plugin',
			version: 'v1.0.0',
			destinationPath: 'C:/HPM/plugins/demo',
			status: 'working',
			stage: 'installing'
		});
		expect(mocks.installHoudiniPlugin).toHaveBeenCalledOnce();
		expect(mocks.goto).toHaveBeenCalledWith('/installs');

		cancelInstallJob(installJobsState.jobs[0].id);
		await vi.waitFor(() => expect(installJobsState.jobs[0].status).toBe('cancelled'));
	});
});
