import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HoudiniDiscoveryResponse, HoudiniInstall } from '$lib/houdini/types';
import { installJobsState, retryInstallJob, startInstallJob } from './install-jobs.svelte';
import type { InstallDialogOptions, InstallDialogPlugin, InstallDialogSelection } from './types';
import { runPluginInstall } from './install-workflow';

vi.mock('./install-workflow', () => ({
	runPluginInstall: vi.fn()
}));

const cacheMock = vi.hoisted(() => ({ setLibraryDiscoveryCache: vi.fn() }));
vi.mock('$lib/library-state.svelte', () => cacheMock);

vi.mock('$lib/activity/activity-history.svelte', () => ({ recordActivityEvent: vi.fn() }));
vi.mock('$lib/settings/activity-settings.svelte', () => ({
	getActivityHistoryRetention: vi.fn(),
	initializeActivitySettings: vi.fn()
}));

const mockedRunPluginInstall = vi.mocked(runPluginInstall);

const installs = [
	{ id: 'houdini:20.5', label: 'Houdini 20.5' },
	{ id: 'houdini:21.0', label: 'Houdini 21.0' }
] as HoudiniInstall[];

function createRecipe() {
	const plugin: InstallDialogPlugin = {
		id: 'github:example/demo',
		name: 'Demo Plugin',
		repositoryUrl: 'https://github.com/example/demo',
		packageFile: 'config/Demo.json',
		packageFiles: ['config/Demo.json', 'Demo.json'],
		manifestPreflight: {
			'config/Demo.json': {
				content: '{"hpath":"$DEMO"}',
				recognized: true,
				fatal: false,
				issues: []
			}
		}
	};
	const selection: InstallDialogSelection = {
		packageFile: 'config/Demo.json',
		version: 'v1.4.2',
		installIds: ['houdini:20.5', 'houdini:21.0'],
		destinationPath: 'C:/HPM/plugins/demo',
		includeHpmMetadata: true,
		generatedConfigText: '{\n  "hpath": "C:/HPM/plugins/demo"\n}\n',
		correctedConfigText: '{\n  "hpath": "$DEMO",\n  "enable": false\n}\n'
	};
	const options: InstallDialogOptions = {
		openInstalledFolder: true,
		openInstalledConfig: false
	};
	const applyDiscovery = vi.fn();
	const postInstallActions = vi.fn();
	const onSuccess = vi.fn();
	const getErrorMessage = vi.fn();
	return {
		plugin,
		selection,
		options,
		applyDiscovery,
		postInstallActions,
		onSuccess,
		getErrorMessage
	};
}

describe('install job retry recipes', () => {
	beforeEach(() => {
		installJobsState.jobs = [];
		vi.clearAllMocks();
	});

	it.each(['error', 'success'] as const)(
		'starts a fresh job from the original recipe after a %s job',
		(status) => {
			const recipe = createRecipe();
			const originalJob = startInstallJob({
				...recipe,
				installs,
				identity: {
					pluginId: 'github:example/demo',
					repositoryUrl: 'https://github.com/example/demo',
					packageFile: 'config/Demo.json'
				}
			});
			originalJob.status = status;
			originalJob.stage = status === 'error' ? 'error' : 'complete';

			recipe.selection.installIds[0] = 'mutated-install';
			recipe.selection.version = 'mutated-version';
			recipe.options.openInstalledFolder = false;
			recipe.plugin.packageFiles?.reverse();

			const retry = retryInstallJob(originalJob.id);

			expect(retry).toBeDefined();
			expect(retry?.id).not.toBe(originalJob.id);
			expect(retry).toMatchObject({
				pluginId: 'github:example/demo',
				pluginName: 'Demo Plugin',
				version: 'v1.4.2',
				installIds: ['houdini:20.5', 'houdini:21.0'],
				destinationPath: 'C:/HPM/plugins/demo',
				installLabels: ['Houdini 20.5', 'Houdini 21.0'],
				status: 'working'
			});
			expect(mockedRunPluginInstall).toHaveBeenNthCalledWith(
				2,
				expect.objectContaining({
					id: 'github:example/demo',
					repositoryUrl: 'https://github.com/example/demo',
					packageFiles: ['config/Demo.json', 'Demo.json']
				}),
				{
					packageFile: 'config/Demo.json',
					version: 'v1.4.2',
					installIds: ['houdini:20.5', 'houdini:21.0'],
					destinationPath: 'C:/HPM/plugins/demo',
					includeHpmMetadata: true,
					generatedConfigText: '{\n  "hpath": "C:/HPM/plugins/demo"\n}\n',
					correctedConfigText: '{\n  "hpath": "$DEMO",\n  "enable": false\n}\n'
				},
				{ openInstalledFolder: true, openInstalledConfig: false },
				[
					{ id: 'houdini:20.5', label: 'Houdini 20.5' },
					{ id: 'houdini:21.0', label: 'Houdini 21.0' }
				],
				expect.objectContaining({ applyDiscovery: expect.any(Function) }),
				{
					pluginId: 'github:example/demo',
					repositoryUrl: 'https://github.com/example/demo',
					packageFile: 'config/Demo.json'
				}
			);

			const retryCallbacks = mockedRunPluginInstall.mock.calls[1][4]!;
			expect(retryCallbacks).not.toHaveProperty('postInstallActions');
			expect(retryCallbacks).not.toHaveProperty('onSuccess');
			expect(retryCallbacks).not.toHaveProperty('getErrorMessage');
			retryCallbacks.applyDiscovery({} as HoudiniDiscoveryResponse);
			expect(cacheMock.setLibraryDiscoveryCache).toHaveBeenCalledOnce();
			expect(recipe.applyDiscovery).not.toHaveBeenCalled();
			expect(recipe.postInstallActions).not.toHaveBeenCalled();
			expect(recipe.onSuccess).not.toHaveBeenCalled();
			expect(recipe.getErrorMessage).not.toHaveBeenCalled();
		}
	);

	it.each(['working', 'cancelled'] as const)('does not retry a %s job', (status) => {
		const job = startInstallJob({ ...createRecipe(), installs });
		job.status = status;

		expect(retryInstallJob(job.id)).toBeUndefined();
		expect(mockedRunPluginInstall).toHaveBeenCalledOnce();
	});
});
