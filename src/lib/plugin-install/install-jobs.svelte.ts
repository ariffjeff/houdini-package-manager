import { browser } from '$app/environment';
import type {
	HoudiniDiscoveryResponse,
	HoudiniInstall,
	InstallProgress,
	InstallPluginRequest
} from '$lib/houdini/types';
import type { ActivityEvent, ActivityEventStatus } from '$lib/activity/types';
import { readActivityEvents, writeActivityEvents } from '$lib/activity/activity-history';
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
	installs: HoudiniInstall[];
	identity?: Pick<InstallPluginRequest, 'pluginId' | 'repositoryUrl' | 'packageFile'>;
	applyDiscovery?: (response: HoudiniDiscoveryResponse) => void;
	postInstallActions?: InstallWorkflowCallbacks['postInstallActions'];
	onSuccess?: (message: string) => void;
	getErrorMessage?: (error: unknown) => string;
};

const retainedCompletedJobLimit = 25;

export const installJobsState = $state({
	jobs: [] as InstallJob[]
});

let jobSequence = 0;
const controllers = new Map<string, AbortController>();

export function startInstallJob(options: StartInstallJobOptions): InstallJob {
	const now = new Date();
	const id = `${now.getTime()}-${jobSequence++}`;
	const installLabels = options.selection.installIds.map(
		(installId) => options.installs.find((install) => install.id === installId)?.label ?? installId
	);
	const job: InstallJob = {
		id,
		pluginId: options.plugin.id,
		pluginName: options.plugin.name,
		version: options.selection.version,
		installLabels,
		status: 'working',
		stage: 'preparing',
		message: 'Preparing Git checkout…',
		startedAt: now.toISOString()
	};

	const existingJobs = installJobsState.jobs;
	const activeJobs = existingJobs.filter((candidate) => candidate.status === 'working');
	const completedJobs = existingJobs.filter((candidate) => candidate.status !== 'working');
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
				updateJob({ status: 'error', stage: 'error', finishedAt: new Date().toISOString() });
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
					? { finishedAt: new Date().toISOString() }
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

export function cancelInstallJob(id: string): void {
	controllers.get(id)?.abort();
}

function recordInstallActivity(event: {
	kind: 'install';
	status: ActivityEventStatus;
	title: string;
	detail: string;
}): void {
	if (!browser) return;

	initializeActivitySettings();
	const retention = getActivityHistoryRetention();
	if (retention <= 0) return;

	try {
		const timestamp = new Date().toISOString();
		const history = readActivityEvents(localStorage, retention);
		const activity: ActivityEvent = {
			...event,
			id: `${timestamp}-install-${jobSequence++}`,
			timestamp
		};
		writeActivityEvents(localStorage, [activity, ...history], retention);
	} catch {
		// Installation should finish even when activity history storage is unavailable.
	}
}
