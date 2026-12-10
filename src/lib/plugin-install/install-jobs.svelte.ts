import { browser } from '$app/environment';
import { SvelteDate, SvelteMap } from 'svelte/reactivity';
import type {
	HoudiniDiscoveryResponse,
	HoudiniInstall,
	InstallProgress,
	InstallPluginRequest
} from '$lib/houdini/types';
import type { ActivityEventStatus } from '$lib/activity/types';
import { recordActivityEvent } from '$lib/activity/activity-history.svelte';
import {
	getActivityHistoryRetention,
	initializeActivitySettings
} from '$lib/settings/activity-settings.svelte';
import { setLibraryDiscoveryCache } from '$lib/library-state.svelte';
import { runPluginInstall, type InstallWorkflowCallbacks } from './install-workflow';
import type {
	InstallDialogOptions,
	InstallDialogPlugin,
	InstallDialogSelection,
	InstallDialogState
} from './types';

export type InstallJobStatus = 'working' | 'success' | 'error' | 'cancelled';
export type InstallJobStage =
	InstallProgress['stage'] | 'preparing' | 'finalizing' | 'complete' | 'cancelled' | 'error';

export type InstallJob = {
	id: string;
	pluginId: string;
	pluginName: string;
	version: string;
	installIds: string[];
	destinationPath: string;
	installLabels: string[];
	status: InstallJobStatus;
	stage: InstallJobStage;
	percentage?: number;
	message: string;
	startedAt: string;
	finishedAt?: string;
};

export type StartInstallJobOptions = {
	plugin: InstallDialogPlugin;
	selection: InstallDialogSelection;
	options: InstallDialogOptions;
	installs: Array<Pick<HoudiniInstall, 'id' | 'label'>>;
	identity?: Pick<InstallPluginRequest, 'pluginId' | 'repositoryUrl' | 'packageFile'>;
	applyDiscovery?: (response: HoudiniDiscoveryResponse) => void;
	postInstallActions?: InstallWorkflowCallbacks['postInstallActions'];
	onSuccess?: (message: string) => void;
	getErrorMessage?: (error: unknown) => string;
};

type InstallJobRecipe = Pick<
	StartInstallJobOptions,
	'plugin' | 'selection' | 'options' | 'installs'
> & {
	identity: NonNullable<StartInstallJobOptions['identity']>;
};

const retainedCompletedJobLimit = 25;

export const installJobsState = $state({
	jobs: [] as InstallJob[]
});

let jobSequence = 0;
const controllers = new SvelteMap<string, AbortController>();
const jobRecipes = new Map<string, InstallJobRecipe>();

export function startInstallJob(options: StartInstallJobOptions): InstallJob {
	const now = new SvelteDate();
	const id = `${now.getTime()}-${jobSequence++}`;
	jobRecipes.set(id, snapshotRecipe(options));
	const installLabels = options.selection.installIds.map(
		(installId) => options.installs.find((install) => install.id === installId)?.label ?? installId
	);
	const job: InstallJob = {
		id,
		pluginId: options.plugin.id,
		pluginName: options.plugin.name,
		version: options.selection.version,
		installIds: [...options.selection.installIds],
		destinationPath: options.selection.destinationPath,
		installLabels,
		status: 'working',
		stage: 'preparing',
		message: 'Preparing Git checkout…',
		startedAt: now.toISOString()
	};

	const existingJobs = installJobsState.jobs;
	const activeJobs = existingJobs.filter((candidate) => candidate.status === 'working');
	const completedJobs = existingJobs.filter((candidate) => candidate.status !== 'working');
	for (const evictedJob of completedJobs.slice(retainedCompletedJobLimit)) {
		jobRecipes.delete(evictedJob.id);
	}
	installJobsState.jobs = [
		job,
		...activeJobs,
		...completedJobs.slice(0, retainedCompletedJobLimit)
	];

	const updateJob = (update: Partial<InstallJob>) => {
		const activeJob = installJobsState.jobs.find((candidate) => candidate.id === id);
		if (activeJob) Object.assign(activeJob, update);
	};

	const callbacks: InstallWorkflowCallbacks = {
		applyDiscovery: (response) => {
			setLibraryDiscoveryCache(response);
			options.applyDiscovery?.(response);
		},
		setState: (state: InstallDialogState) => {
			if (state === 'working') updateJob({ status: 'working' });
			if (state === 'error') {
				updateJob({ status: 'error', stage: 'error', finishedAt: new SvelteDate().toISOString() });
			}
		},
		setMessage: (message) => updateJob({ message }),
		onProgress: (progress) =>
			updateJob({
				stage: progress.stage,
				percentage: progress.percentage,
				message: progress.message
			}),
		setController: (controller) => {
			if (controller) controllers.set(id, controller);
			else controllers.delete(id);
		},
		onStage: (stage) => {
			const status: InstallJobStatus =
				stage === 'complete'
					? 'success'
					: stage === 'error'
						? 'error'
						: stage === 'cancelled'
							? 'cancelled'
							: 'working';
			updateJob({
				stage,
				status,
				...(status === 'success' || status === 'error' || status === 'cancelled'
					? { finishedAt: new SvelteDate().toISOString() }
					: {})
			});
			if (stage === 'finalizing') {
				updateJob({
					message: 'Installer response received. Finalizing installation…',
					percentage: undefined
				});
			}
		},
		recordActivity: recordInstallActivity,
		...(options.postInstallActions ? { postInstallActions: options.postInstallActions } : {}),
		...(options.onSuccess ? { onSuccess: options.onSuccess } : {}),
		...(options.getErrorMessage ? { getErrorMessage: options.getErrorMessage } : {})
	};

	void runPluginInstall(
		options.plugin,
		options.selection,
		options.options,
		options.installs,
		callbacks,
		options.identity
	);

	return job;
}

export function retryInstallJob(id: string): InstallJob | undefined {
	const previousJob = installJobsState.jobs.find((job) => job.id === id);
	if (!previousJob || (previousJob.status !== 'error' && previousJob.status !== 'success')) {
		return undefined;
	}

	const recipe = jobRecipes.get(id);
	if (!recipe) return undefined;

	return startInstallJob({
		plugin: recipe.plugin,
		selection: recipe.selection,
		options: recipe.options,
		installs: recipe.installs,
		identity: recipe.identity
	});
}

export function cancelInstallJob(id: string): void {
	controllers.get(id)?.abort();
}

function snapshotRecipe(options: StartInstallJobOptions): InstallJobRecipe {
	const plugin = options.plugin;
	const selection = options.selection;
	return {
		plugin: {
			...plugin,
			...(plugin.packageFiles ? { packageFiles: [...plugin.packageFiles] } : {}),
			...(plugin.manifestPreflight
				? {
						manifestPreflight: Object.fromEntries(
							Object.entries(plugin.manifestPreflight).map(([packageFile, preflight]) => [
								packageFile,
								{
									...preflight,
									issues: preflight.issues.map((issue) => ({ ...issue }))
								}
							])
						)
					}
				: {})
		},
		selection: { ...selection, installIds: [...selection.installIds] },
		options: { ...options.options },
		installs: selection.installIds.flatMap((installId) => {
			const install = options.installs.find((candidate) => candidate.id === installId);
			return install ? [{ id: install.id, label: install.label }] : [];
		}),
		identity: { ...(options.identity ?? { pluginId: plugin.id }) }
	};
}

function recordInstallActivity(event: {
	kind: 'install';
	status: ActivityEventStatus;
	title: string;
	detail: string;
}): void {
	if (!browser) return;

	initializeActivitySettings();
	recordActivityEvent(event, getActivityHistoryRetention());
}
