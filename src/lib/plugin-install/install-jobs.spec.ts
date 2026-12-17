import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HoudiniDiscoveryResponse, HoudiniInstall } from '#lib/houdini/types.ts';
import type { ActivityEvent } from '#lib/activity/types.ts';
import { installJobsState, retryInstallJob, startInstallJob } from './install-jobs.svelte';
import type { InstallDialogOptions, InstallDialogPlugin, InstallDialogSelection } from './types';
import { runPluginInstall } from './install-workflow';

vi.mock('./install-workflow', () => ({
	runPluginInstall: vi.fn()
}));

const cacheMock = vi.hoisted(() => ({ setLibraryDiscoveryCache: vi.fn() }));
vi.mock('#lib/library-state.svelte.ts', () => cacheMock);

const activityMock = vi.hoisted(() => ({
	events: [] as ActivityEvent[],
	recordActivityEvent: vi.fn()
}));
vi.mock('$app/env', () => ({ browser: true }));
vi.mock('#lib/activity/activity-history.svelte.ts', () => ({
	activityHistoryState: {
		get events() {
			return activityMock.events;
		}
	},
	recordActivityEvent: activityMock.recordActivityEvent
}));
vi.mock('#lib/settings/activity-settings.svelte.ts', () => ({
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
		activityMock.events = [];
		vi.clearAllMocks();
	});

	it('updates the reactive job state for progress callbacks', () => {
		const job = startInstallJob({ ...createRecipe(), installs });
		const callbacks = mockedRunPluginInstall.mock.calls[0][4]!;

		callbacks.onProgress?.({
			stage: 'downloading',
			percentage: 47,
			message: 'Receiving objects: 47%'
		});

		expect(installJobsState.jobs[0]).toMatchObject({
			id: job.id,
			stage: 'downloading',
			percentage: 47,
			message: 'Receiving objects: 47%'
		});
	});

	it('preserves a resolved payload commit for retry recipes', () => {
		const job = startInstallJob({ ...createRecipe(), installs });
		const callbacks = mockedRunPluginInstall.mock.calls[0][4]!;
		const resolvedCommit = '1111111111111111111111111111111111111111';
		const resolvedPath = 'C:/HPM/plugins/demo/versions/1111111111111111111111111111111111111111';
		callbacks.onResult?.({
			message: 'Installed Demo Plugin.',
			discovery: {} as HoudiniDiscoveryResponse,
			resolvedVersion: 'v1.4.2',
			resolvedCommit,
			resolvedPath,
			payloads: [
				{
					installId: 'houdini:20.5',
					packagePath: 'C:/Houdini/packages/Demo.json',
					payloadPath: resolvedPath,
					resolvedCommit,
					resolvedVersion: 'v1.4.2'
				}
			]
		});

		expect(job.resolvedCommit).toBe(resolvedCommit);
		expect(job.resolvedPath).toBe(resolvedPath);
		job.status = 'success';
		job.stage = 'complete';
		const retry = retryInstallJob(job.id);
		expect(retry?.resolvedCommit).toBe(resolvedCommit);
		expect(retry?.resolvedPath).toBe(resolvedPath);
		expect(mockedRunPluginInstall.mock.calls[1][1]).toMatchObject({
			resolvedCommit,
			resolvedPath
		});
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

	it('uses only pluginId when no explicit request identity is supplied', () => {
		const job = startInstallJob({ ...createRecipe(), installs });

		expect(job.recipe?.identity).toEqual({ pluginId: 'github:example/demo' });
	});

	it('records a serializable recipe with terminal install events', () => {
		const recipe = createRecipe();
		const job = startInstallJob({
			...recipe,
			installs,
			identity: {
				pluginId: 'github:example/demo',
				packageFile: 'config/Demo.json'
			}
		});
		const callbacks = mockedRunPluginInstall.mock.calls[0][4]!;
		callbacks.setMessage('Installed the plugin successfully.');
		callbacks.recordActivity?.({
			kind: 'install',
			status: 'success',
			title: 'Installed Demo Plugin',
			detail: 'v1.4.2 · Houdini 20.5, Houdini 21.0'
		});

		expect(activityMock.recordActivityEvent).toHaveBeenCalledOnce();
		const [event] = activityMock.recordActivityEvent.mock.calls[0]!;
		expect(event.install).toMatchObject({
			jobId: job.id,
			startedAt: job.startedAt,
			installLabels: ['Houdini 20.5', 'Houdini 21.0'],
			message: 'Installed the plugin successfully.',
			recipe: {
				plugin: {
					id: 'github:example/demo',
					name: 'Demo Plugin',
					repositoryUrl: 'https://github.com/example/demo'
				},
				identity: {
					pluginId: 'github:example/demo',
					packageFile: 'config/Demo.json'
				},
				selection: {
					packageFile: 'config/Demo.json',
					version: 'v1.4.2',
					destinationPath: 'C:/HPM/plugins/demo',
					installIds: ['houdini:20.5', 'houdini:21.0'],
					generatedConfigText: '{\n  "hpath": "C:/HPM/plugins/demo"\n}\n',
					correctedConfigText: '{\n  "hpath": "$DEMO",\n  "enable": false\n}\n'
				},
				options: { openInstalledFolder: true, openInstalledConfig: false }
			}
		});
		expect(JSON.stringify(event)).not.toContain('applyDiscovery');
		expect(JSON.stringify(event)).not.toContain('postInstallActions');
	});

	it('preserves a repository-only identity in the recipe and reinstall call', () => {
		const original = startInstallJob({
			...createRecipe(),
			installs,
			identity: {
				repositoryUrl: 'https://github.com/example/demo',
				packageFile: 'config/Demo.json'
			}
		});

		expect(original.recipe?.identity).toEqual({
			repositoryUrl: 'https://github.com/example/demo',
			packageFile: 'config/Demo.json'
		});

		original.status = 'error';
		retryInstallJob(original.id);

		const retryIdentity = mockedRunPluginInstall.mock.calls[1]?.[5];
		expect(retryIdentity).toEqual({
			repositoryUrl: 'https://github.com/example/demo',
			packageFile: 'config/Demo.json'
		});
		expect(retryIdentity).not.toHaveProperty('pluginId');
	});

	it('retries a persisted event recipe after the in-memory jobs are gone', () => {
		const original = startInstallJob({
			...createRecipe(),
			installs,
			identity: { pluginId: 'github:example/demo' }
		});
		const persistedRecipe = JSON.parse(JSON.stringify(original.recipe));
		persistedRecipe.identity = {
			pluginId: 'github:example/demo',
			repositoryUrl: 'https://github.com/example/demo',
			packageFile: 'config/Demo.json'
		};
		mockedRunPluginInstall.mockClear();
		installJobsState.jobs = [];
		activityMock.events = [
			{
				id: 'persisted-event',
				timestamp: '2026-10-04T11:00:00.000Z',
				kind: 'install',
				status: 'error',
				title: 'Installation failed for Demo Plugin',
				detail: 'The install failed.',
				install: {
					jobId: 'legacy-persisted-job',
					startedAt: original.startedAt,
					installLabels: ['Houdini 20.5', 'Houdini 21.0'],
					message: 'The install failed.',
					recipe: persistedRecipe
				}
			}
		];

		const retried = retryInstallJob('legacy-persisted-job');

		expect(retried).toBeDefined();
		expect(retried?.id).not.toBe(original.id);
		expect(retried).toMatchObject({
			pluginId: 'github:example/demo',
			pluginName: 'Demo Plugin',
			version: 'v1.4.2',
			installIds: ['houdini:20.5', 'houdini:21.0'],
			destinationPath: 'C:/HPM/plugins/demo',
			status: 'working'
		});
		expect(mockedRunPluginInstall).toHaveBeenCalledOnce();
		expect(mockedRunPluginInstall.mock.calls[0]?.[5]).toEqual({
			repositoryUrl: 'https://github.com/example/demo',
			packageFile: 'config/Demo.json'
		});
		expect(mockedRunPluginInstall.mock.calls[0]?.[5]).not.toHaveProperty('pluginId');
	});
});
