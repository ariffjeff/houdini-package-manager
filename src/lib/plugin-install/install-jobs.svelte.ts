import { browser } from '$app/env';
import { SvelteDate, SvelteMap } from 'svelte/reactivity';
import type {
	HoudiniDiscoveryResponse,
	HoudiniInstall,
	InstallProgress
} from '#lib/houdini/types.ts';
import type { ActivityEventStatus, InstallActivityMetadata } from '#lib/activity/types.ts';
import {
	activityHistoryState,
	recordActivityEvent
} from '#lib/activity/activity-history.svelte.ts';
import {
	getActivityHistoryRetention,
	initializeActivitySettings
} from '#lib/settings/activity-settings.svelte.ts';
import { setLibraryDiscoveryCache } from '#lib/library-state.svelte.ts';
import { runPluginInstall, type InstallWorkflowCallbacks } from './install-workflow';
import { normalizeInstallJobRecipe } from './types';
import type {
	InstallDialogOptions,
	InstallDialogPlugin,
	InstallDialogSelection,
	InstallDialogState,
	InstallPluginIdentity,
	InstallJobRecipe
} from './types';

export type InstallJobStatus = 'working' | 'success' | 'error' | 'cancelled';
export type InstallJobStage =
	InstallProgress['stage'] | 'preparing' | 'finalizing' | 'complete' | 'cancelled' | 'error';

export class InstallJob {
	id: string;
	pluginId: string;
	pluginName: string;
	version: string;
	resolvedCommit?: string;
	resolvedPath?: string;
	archivePath?: string;
	adoptedCommit?: string;
	installIds: string[];
	destinationPath: string;
	installLabels: string[];
	status: InstallJobStatus;
	stage: InstallJobStage;
	percentage?: number;
	message: string;
	startedAt: string;
	finishedAt?: string;
	recipe?: InstallJobRecipe;
	update?: (update: Partial<InstallJob>) => void;
	retry?: () => InstallJob | undefined;
	cancel?: () => void;

	constructor(job: Omit<InstallJob, 'update' | 'retry' | 'cancel'>) {
		this.id = job.id;
		this.pluginId = job.pluginId;
		this.pluginName = job.pluginName;
		this.version = job.version;
		this.resolvedCommit = job.resolvedCommit;
		this.resolvedPath = job.resolvedPath;
		this.archivePath = job.archivePath;
		this.adoptedCommit = job.adoptedCommit;
		this.installIds = job.installIds;
		this.destinationPath = job.destinationPath;
		this.installLabels = job.installLabels;
		this.status = job.status;
		this.stage = job.stage;
		this.percentage = job.percentage;
		this.message = job.message;
		this.startedAt = job.startedAt;
		this.finishedAt = job.finishedAt;
		this.recipe = job.recipe;
		this.update = (update) => Object.assign(this, update);
		this.retry = () => retryInstallJob(this.id);
		this.cancel = () => cancelInstallJob(this.id);
	}
}

export type StartInstallJobOptions = {
	plugin: InstallDialogPlugin;
	selection: InstallDialogSelection;
	options: InstallDialogOptions;
	installs: Array<Pick<HoudiniInstall, 'id' | 'label'>>;
	identity?: InstallPluginIdentity;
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
const controllers = new SvelteMap<string, AbortController>();
const jobRecipes = new SvelteMap<string, InstallJobRecipe>();

export function startInstallJob(options: StartInstallJobOptions): InstallJob {
	const now = new SvelteDate();
	const id = `${now.getTime()}-${jobSequence++}`;
	const recipe = snapshotRecipe(options);
	jobRecipes.set(id, recipe);
	const installLabels = options.selection.installIds.map(
		(installId) => options.installs.find((install) => install.id === installId)?.label ?? installId
	);
	const job = new InstallJob({
		id,
		pluginId: options.plugin.id,
		pluginName: options.plugin.name,
		version: options.selection.version,
		resolvedCommit: options.selection.resolvedCommit,
		resolvedPath: options.selection.resolvedPath,
		installIds: [...options.selection.installIds],
		destinationPath: options.selection.destinationPath,
		installLabels,
		status: 'working',
		stage: 'preparing',
		message: 'Preparing Git checkout…',
		startedAt: now.toISOString(),
		recipe
	});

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
		if (!activeJob) return;
		activeJob.update?.(update);
		installJobsState.jobs = [...installJobsState.jobs];
	};

	const callbacks: InstallWorkflowCallbacks = {
		applyDiscovery: (response) => {
			setLibraryDiscoveryCache(response);
			options.applyDiscovery?.(response);
		},
		onResult: (result) => {
			updateJob({
				resolvedCommit: result.resolvedCommit,
				resolvedPath: result.resolvedPath,
				archivePath: result.archivePath,
				adoptedCommit: result.adoptedCommit
			});
			const storedRecipe = jobRecipes.get(id);
			if (storedRecipe) {
				storedRecipe.selection.resolvedCommit = result.resolvedCommit;
				storedRecipe.selection.resolvedPath = result.resolvedPath;
				const activeJob = installJobsState.jobs.find((candidate) => candidate.id === id);
				if (activeJob) activeJob.recipe = storedRecipe;
			}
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
		recordActivity: (event) => {
			const message =
				installJobsState.jobs.find((candidate) => candidate.id === id)?.message ?? event.detail;
			recordInstallActivity(event, {
				jobId: id,
				startedAt: job.startedAt,
				installLabels,
				message,
				recipe
			});
		},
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
	const historicalEvent = activityHistoryState.events.find(
		(event) => event.kind === 'install' && event.install?.jobId === id
	);
	const status = previousJob?.status ?? historicalEvent?.status;
	if (status !== 'error' && status !== 'success') {
		return undefined;
	}

	const storedRecipe =
		jobRecipes.get(id) ?? previousJob?.recipe ?? historicalEvent?.install?.recipe;
	if (!storedRecipe) return undefined;
	const recipe = normalizeInstallJobRecipe(storedRecipe);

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
			id: plugin.id,
			name: plugin.name,
			...(plugin.repositoryUrl !== undefined ? { repositoryUrl: plugin.repositoryUrl } : {}),
			...(plugin.packageFile !== undefined ? { packageFile: plugin.packageFile } : {}),
			...(plugin.packageFiles ? { packageFiles: [...plugin.packageFiles] } : {})
		},
		selection: { ...selection, installIds: [...selection.installIds] },
		options: { ...options.options },
		installs: selection.installIds.flatMap((installId) => {
			const install = options.installs.find((candidate) => candidate.id === installId);
			return install ? [{ id: install.id, label: install.label }] : [];
		}),
		identity: options.identity ? { ...options.identity } : { pluginId: plugin.id }
	};
}

function recordInstallActivity(
	event: {
		kind: 'install';
		status: ActivityEventStatus;
		title: string;
		detail: string;
	},
	install: InstallActivityMetadata
): void {
	if (!browser) return;

	initializeActivitySettings();
	recordActivityEvent({ ...event, install }, getActivityHistoryRetention());
}
