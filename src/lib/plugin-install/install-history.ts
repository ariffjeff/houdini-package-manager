import type { ActivityEvent } from '#lib/activity/types.ts';
import type { InstallJob } from './install-jobs.svelte';
import type { InstallJobRecipe } from './types';

export type InstallHistoryItem = Omit<
	InstallJob,
	'pluginId' | 'version' | 'destinationPath' | 'startedAt' | 'finishedAt'
> & {
	pluginId?: string;
	version?: string;
	destinationPath?: string;
	resolvedCommit?: string;
	resolvedPath?: string;
	archivePath?: string;
	adoptedCommit?: string;
	startedAt?: string;
	finishedAt?: string;
	recipe?: InstallJobRecipe;
};

function activityName(event: ActivityEvent): string {
	const metadataName = event.install?.recipe?.plugin.name;
	if (metadataName) return metadataName;

	const title = event.title;
	return title
		.replace(/^Installed\s+/i, '')
		.replace(/^Installation failed for\s+/i, '')
		.replace(/^Installation cancelled for\s+/i, '');
}

function activityHistoryItem(event: ActivityEvent): InstallHistoryItem {
	const metadata = event.install;
	const recipe = metadata?.recipe;
	return {
		id: metadata?.jobId ?? `activity:${event.id}`,
		pluginId: metadata?.pluginId ?? recipe?.identity.pluginId ?? recipe?.plugin.id,
		pluginName: activityName(event),
		version: recipe?.selection.version,
		resolvedCommit: recipe?.selection.resolvedCommit,
		resolvedPath: recipe?.selection.resolvedPath,
		installIds: metadata?.installId
			? [metadata.installId]
			: recipe
				? [...recipe.selection.installIds]
				: [],
		destinationPath: metadata?.destinationPath ?? recipe?.selection.destinationPath,
		installLabels: metadata?.installLabels ?? [],
		status: event.status,
		stage: event.status === 'success' ? 'complete' : event.status,
		message: metadata?.message ?? event.detail,
		startedAt: metadata?.startedAt,
		finishedAt: event.timestamp,
		recipe
	};
}

function sortTimestamp(item: InstallHistoryItem): number {
	const timestamp = Date.parse(item.startedAt ?? item.finishedAt ?? '');
	return Number.isNaN(timestamp) ? 0 : timestamp;
}

/**
 * Build the visible install list from durable activity records plus richer
 * in-memory jobs. An activity event linked to a job replaces rather than
 * duplicates that job.
 */
export function deriveInstallHistory(
	jobs: InstallJob[],
	events: ActivityEvent[]
): { working: InstallJob[]; terminal: InstallHistoryItem[] } {
	const installEvents = events.filter((event) => event.kind === 'install');
	const eventByJobId = new Map(
		installEvents.flatMap((event) => (event.install ? [[event.install.jobId, event] as const] : []))
	);
	const matchedEventIds = new Set<string>();
	const working: InstallJob[] = [];
	const terminal: InstallHistoryItem[] = [];

	for (const job of jobs) {
		if (job.status === 'working') {
			working.push(job);
			continue;
		}

		const event = eventByJobId.get(job.id);
		if (event) matchedEventIds.add(event.id);
		const metadata = event?.install;
		const recipe = job.recipe ?? metadata?.recipe;
		terminal.push({
			...job,
			pluginId:
				job.pluginId || metadata?.pluginId || recipe?.identity.pluginId || recipe?.plugin.id || '',
			pluginName: job.pluginName || recipe?.plugin.name || (event ? activityName(event) : ''),
			version: job.version || recipe?.selection.version || '',
			installIds:
				job.installIds.length > 0
					? job.installIds
					: metadata?.installId
						? [metadata.installId]
						: recipe
							? [...recipe.selection.installIds]
							: [],
			destinationPath:
				job.destinationPath || metadata?.destinationPath || recipe?.selection.destinationPath || '',
			resolvedCommit: job.resolvedCommit || recipe?.selection.resolvedCommit,
			resolvedPath: job.resolvedPath || recipe?.selection.resolvedPath,
			archivePath: job.archivePath,
			adoptedCommit: job.adoptedCommit,
			installLabels:
				job.installLabels.length > 0 ? job.installLabels : (metadata?.installLabels ?? []),
			message: job.message || metadata?.message || event?.detail || '',
			startedAt: job.startedAt || metadata?.startedAt || '',
			finishedAt: job.finishedAt ?? event?.timestamp,
			recipe
		});
	}

	for (const event of installEvents) {
		if (matchedEventIds.has(event.id)) continue;
		terminal.push(activityHistoryItem(event));
	}

	working.sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
	terminal.sort((left, right) => sortTimestamp(right) - sortTimestamp(left));
	return { working, terminal };
}

export function hasInstallRecipe(item: Pick<InstallHistoryItem, 'recipe'>): boolean {
	const recipe = item.recipe;
	return Boolean(
		recipe &&
		recipe.plugin.id &&
		recipe.plugin.name &&
		Boolean(recipe.identity.pluginId) !== Boolean(recipe.identity.repositoryUrl) &&
		recipe.selection.packageFile &&
		recipe.selection.version &&
		recipe.selection.destinationPath &&
		recipe.selection.installIds.length > 0 &&
		typeof recipe.selection.generatedConfigText === 'string' &&
		typeof recipe.options.openInstalledFolder === 'boolean' &&
		typeof recipe.options.openInstalledConfig === 'boolean'
	);
}
