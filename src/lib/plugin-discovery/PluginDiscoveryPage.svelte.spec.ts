import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { HoudiniDiscoveryResponse, HoudiniInstall } from '#lib/houdini/types.ts';
import { cancelInstallJob, installJobsState } from '#lib/plugin-install/install-jobs.svelte.ts';
import type { PluginDiscoveryCandidate } from './types';
import { persistInstallQueue, pluginDiscoveryState } from './discovery-state.svelte';
import {
	readLibraryDiscoveryCache,
	setLibraryDiscoveryCache,
	resetLibraryDiscoveryCache
} from '#lib/library-state.svelte.ts';
import PluginDiscoveryPage from './PluginDiscoveryPage.svelte';

const mocks = vi.hoisted(() => ({
	fetchHoudiniDiscovery: vi.fn(),
	fetchHoudiniDiscoverySnapshot: vi.fn(),
	installHoudiniPlugin: vi.fn(),
	runHoudiniPluginAction: vi.fn(),
	preflightPluginDestination: vi.fn(),
	goto: vi.fn()
}));

vi.mock('#lib/houdini/client.ts', () => ({
	fetchHoudiniDiscovery: mocks.fetchHoudiniDiscovery,
	fetchHoudiniDiscoverySnapshot: mocks.fetchHoudiniDiscoverySnapshot,
	installHoudiniPlugin: mocks.installHoudiniPlugin,
	runHoudiniPluginAction: mocks.runHoudiniPluginAction,
	preflightPluginDestination: mocks.preflightPluginDestination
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
	plugins: [
		{
			id: 'package:demo',
			name: 'Demo Plugin',
			description: '',
			version: 'v1.0.0',
			license: '',
			source: 'C:/plugins/demo/demo.json',
			tags: [],
			packageFile: 'demo.json',
			packagePath: 'C:/plugins/demo/demo.json',
			origin: 'user',
			valid: true,
			repositoryUrl: 'https://github.com/example/demo',
			availableVersions: ['v1.0.0']
		}
	],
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
		mode: 'install',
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
	localStorage.removeItem('houdini-package-manager.configure-drafts');
	resetLibraryDiscoveryCache();
	vi.clearAllMocks();
});

describe('PluginDiscoveryPage.svelte install handoff', () => {
	beforeEach(() => {
		mocks.fetchHoudiniDiscoverySnapshot.mockResolvedValue(discovery);
		mocks.fetchHoudiniDiscovery.mockResolvedValue(discovery);
		mocks.preflightPluginDestination.mockResolvedValue({
			destinationPath: 'C:/Users/test/Documents/HPM/plugins/houdini-tools',
			fingerprint: '0'.repeat(64),
			state: 'empty',
			entries: [],
			unsafeEntries: []
		});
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

	it('opens Discover from a loaded Library without another snapshot or scan', async () => {
		setLibraryDiscoveryCache(discovery);
		mocks.fetchHoudiniDiscoverySnapshot.mockClear();
		mocks.fetchHoudiniDiscovery.mockClear();
		render(PluginDiscoveryPage);
		await expect.element(page.getByRole('heading', { name: 'Plugin Discovery' })).toBeVisible();
		expect(mocks.fetchHoudiniDiscoverySnapshot).not.toHaveBeenCalled();
		expect(mocks.fetchHoudiniDiscovery).not.toHaveBeenCalled();
	});
	it('shows a styled configure empty state with a Library link', async () => {
		render(PluginDiscoveryPage, { mode: 'configure' });

		await expect
			.element(page.getByRole('heading', { name: 'Choose a plugin configuration', exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByRole('link', { name: 'Open Library', exact: true }))
			.toHaveAttribute('href', '/');
		await expect
			.element(page.getByRole('link', { name: 'Discover plugins', exact: true }))
			.toHaveAttribute('href', '/discover');
	});

	it('persists staged install config edits to both configure storage keys', async () => {
		const staged = candidate('Staged Plugin', 'staged');
		pluginDiscoveryState.installQueue = [staged];
		pluginDiscoveryState.activeInstallKey = 'https://github.com/example/staged::staged.json';
		pluginDiscoveryState.installCandidate = staged;
		pluginDiscoveryState.installDialogOpen = true;
		persistInstallQueue();

		render(PluginDiscoveryPage, { mode: 'configure' });

		await page.getByRole('radio', { name: 'Manual edit' }).click();
		const editedManifest =
			'{"hpath":"C:/staged/persisted","enable":false,"load_package_once":true}';
		await page
			.getByRole('textbox', { name: 'Corrected package manifest JSON' })
			.fill(editedManifest);

		await vi.waitFor(() => {
			const drafts = JSON.parse(
				localStorage.getItem('houdini-package-manager.configure-drafts') ?? '{}'
			) as Record<string, { draft?: { manifestText?: string } }>;
			expect(drafts['https://github.com/example/staged::staged.json']?.draft?.manifestText).toBe(
				editedManifest
			);

			const queue = JSON.parse(
				localStorage.getItem('houdini-package-manager.install-queue') ?? 'null'
			) as { queue?: Array<{ configureState?: { draft?: { manifestText?: string } } }> } | null;
			expect(queue?.queue?.[0]?.configureState?.draft?.manifestText).toBe(editedManifest);
		});

		window.dispatchEvent(new Event('pagehide'));
		cleanup();
		render(PluginDiscoveryPage, { mode: 'configure' });

		await vi.waitFor(() => {
			const textbox = page
				.getByRole('textbox', { name: 'Corrected package manifest JSON' })
				.element() as HTMLTextAreaElement;
			expect(JSON.parse(textbox.value).hpath).toBe('C:/staged/persisted');
		});
	});

	it('persists loaded config edits across configure page remounts', async () => {
		const base = candidate('Demo Plugin', 'demo');
		const editCandidate: PluginDiscoveryCandidate = {
			...base,
			id: 'package:demo',
			mode: 'edit',
			editContext: {
				pluginId: 'package:demo',
				installId: install.id,
				packageFile: base.packageFile,
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				[base.packageFile]: {
					content: '{"hpath":"C:/plugins/demo","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		};
		pluginDiscoveryState.installQueue = [editCandidate];
		pluginDiscoveryState.activeInstallKey = 'edit:package:demo::install:21.0::demo.json';
		pluginDiscoveryState.installCandidate = editCandidate;
		pluginDiscoveryState.installDialogOpen = true;
		persistInstallQueue();

		render(PluginDiscoveryPage, { mode: 'configure' });

		await page.getByRole('radio', { name: 'Manual edit' }).click();
		const editedManifest = '{"hpath":"C:/persisted/demo","enable":false,"load_package_once":true}';
		await page
			.getByRole('textbox', { name: 'Corrected package manifest JSON' })
			.fill(editedManifest);

		await vi.waitFor(() => {
			const drafts = JSON.parse(
				localStorage.getItem('houdini-package-manager.configure-drafts') ?? '{}'
			) as Record<string, { draft?: { manifestText?: string } }>;
			expect(drafts['edit:package:demo::install:21.0::demo.json']?.draft?.manifestText).toBe(
				editedManifest
			);
		});

		// Simulate a stale queue snapshot whose drafts store was cleared.
		localStorage.setItem('houdini-package-manager.configure-drafts', '{}');
		window.dispatchEvent(new Event('pagehide'));
		cleanup();
		render(PluginDiscoveryPage, { mode: 'configure' });

		await expect
			.element(page.getByRole('textbox', { name: 'Corrected package manifest JSON' }))
			.toHaveValue(editedManifest);
	});

	it('creates an install job and navigates to Installs from Configure mode', async () => {
		const submitted = candidate('Demo Plugin', 'demo');
		pluginDiscoveryState.installQueue = [submitted];
		pluginDiscoveryState.activeInstallKey = `${submitted.repositoryUrl}::${submitted.packageFile}`;
		pluginDiscoveryState.installCandidate = submitted;
		pluginDiscoveryState.installDialogOpen = true;

		render(PluginDiscoveryPage, { mode: 'configure' });

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		await vi.waitFor(() => expect(mocks.preflightPluginDestination).toHaveBeenCalled());
		await new Promise((resolve) => setTimeout(resolve, 300));
		await page.getByRole('button', { name: 'Install plugin' }).click();

		expect(installJobsState.jobs).toHaveLength(1);
		expect(installJobsState.jobs[0]).toMatchObject({
			pluginName: 'Demo Plugin',
			status: 'working'
		});
		expect(mocks.goto).toHaveBeenCalledWith('/installs');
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
		await vi.waitFor(() => expect(mocks.preflightPluginDestination).toHaveBeenCalled());
		await new Promise((resolve) => setTimeout(resolve, 300));
		await installButton.click();

		expect(pluginDiscoveryState.installQueue).toHaveLength(1);
		expect(pluginDiscoveryState.installQueue[0].name).toBe(staged.name);
		expect(pluginDiscoveryState.installCandidate?.name).toBe(staged.name);
		expect(pluginDiscoveryState.activeInstallKey).toBe(
			`${staged.repositoryUrl}::${staged.packageFile}`
		);
		expect(installJobsState.jobs).toHaveLength(1);
		expect(installJobsState.jobs[0]).toMatchObject({
			pluginName: 'Demo Plugin',
			version: 'v1.0.0',
			destinationPath: 'C:/Users/test/Documents/HPM/plugins/demo',
			status: 'working'
		});
		expect(mocks.installHoudiniPlugin).toHaveBeenCalledOnce();
		expect(mocks.goto).toHaveBeenCalledWith('/installs');

		cancelInstallJob(installJobsState.jobs[0].id);
		await vi.waitFor(() => expect(installJobsState.jobs[0].status).toBe('cancelled'));
	});

	it('removes an edit queue candidate permanently on refresh', async () => {
		const base = candidate('Demo Plugin', 'demo');
		const editCandidate: PluginDiscoveryCandidate = {
			...base,
			id: 'package:demo',
			mode: 'edit',
			editContext: {
				pluginId: 'package:demo',
				installId: install.id,
				packageFile: base.packageFile,
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				[base.packageFile]: {
					content: '{"hpath":"C:/plugins/demo"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		};
		pluginDiscoveryState.installQueue = [editCandidate];
		pluginDiscoveryState.activeInstallKey = 'edit:package:demo::install:21.0::demo.json';
		pluginDiscoveryState.installCandidate = editCandidate;
		pluginDiscoveryState.installDialogOpen = true;
		persistInstallQueue();

		render(PluginDiscoveryPage, { mode: 'configure' });

		await page.getByRole('button', { name: 'Remove Demo Plugin from install queue' }).click();

		expect(pluginDiscoveryState.installQueue).toEqual([]);
		expect(localStorage.getItem('houdini-package-manager.install-queue')).toBeNull();
		await expect.poll(() => mocks.goto).toHaveBeenCalledWith('/configure', { replace: true });
	});

	it('applies an edit queue candidate with update-config and a discovery rescan', async () => {
		const base = candidate('Demo Plugin', 'demo');
		const editCandidate: PluginDiscoveryCandidate = {
			...base,
			id: 'package:demo',
			mode: 'edit',
			editContext: {
				pluginId: 'package:demo',
				installId: install.id,
				packageFile: base.packageFile,
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				[base.packageFile]: {
					content: '{"hpath":"C:/plugins/demo"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		};
		pluginDiscoveryState.installQueue = [editCandidate];
		pluginDiscoveryState.activeInstallKey = 'edit:package:demo::install:21.0::demo.json';
		pluginDiscoveryState.installCandidate = editCandidate;
		pluginDiscoveryState.installDialogOpen = true;
		mocks.runHoudiniPluginAction.mockResolvedValue({
			message: 'Updated demo.json.',
			discovery
		});

		render(PluginDiscoveryPage, { mode: 'configure' });

		await expect
			.element(page.getByRole('heading', { name: 'Apply config for Demo Plugin', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Apply config', exact: true }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Review config changes', exact: true }))
			.toBeVisible();
		await page
			.getByRole('dialog', { name: 'Review config changes' })
			.getByRole('button', { name: 'Apply config', exact: true })
			.click();

		await vi.waitFor(() =>
			expect(mocks.runHoudiniPluginAction).toHaveBeenCalledWith({
				action: 'update-config',
				pluginId: 'package:demo',
				installId: install.id,
				configText: '{"hpath":"C:/plugins/demo"}'
			})
		);
		expect(pluginDiscoveryState.installQueue).toEqual([]);
		expect(readLibraryDiscoveryCache()).toBe(discovery);
	});
});
