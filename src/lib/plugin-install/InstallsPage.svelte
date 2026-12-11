<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Package, X } from '@lucide/svelte';
	import { activityHistoryState } from '$lib/activity/activity-history.svelte';
	import type { ActivityEvent } from '$lib/activity/types';
	import { runHoudiniPluginAction } from '$lib/houdini/client';
	import { libraryNavigationState, readLibraryDiscoveryCache } from '$lib/library-state.svelte';
	import { normalizeGithubRepositoryUrl } from '$lib/plugin-discovery/repository-url';
	import { HPM_STORAGE_KEYS } from '$lib/settings/local-storage';
	import {
		cancelInstallJob,
		installJobsState,
		retryInstallJob,
		type InstallJob
	} from './install-jobs.svelte';
	import {
		deriveInstallHistory,
		hasInstallRecipe,
		type InstallHistoryItem
	} from './install-history';

	type InstallDisplayStage = InstallJob['stage'];

	const dismissedHistoryStorageKey = HPM_STORAGE_KEYS.dismissedInstallHistory;

	function readDismissedHistoryIds(): string[] {
		try {
			const stored = localStorage.getItem(dismissedHistoryStorageKey);
			if (!stored) return [];
			const parsed: unknown = JSON.parse(stored);
			return Array.isArray(parsed)
				? [...new Set(parsed.filter((id): id is string => typeof id === 'string'))]
				: [];
		} catch {
			return [];
		}
	}

	let dismissedHistoryIds = $state<string[]>([]);
	let folderActionErrors = $state<Record<string, string>>({});
	let folderActionStates = $state<Record<string, 'pending' | 'success'>>({});
	onMount(() => {
		dismissedHistoryIds = readDismissedHistoryIds();
	});
	let history = $derived(
		deriveInstallHistory(
			installJobsState.jobs,
			normalizeActivityEvents(activityHistoryState.events)
		)
	);
	let workingJobs = $derived(history.working);
	let terminalJobs = $derived(history.terminal);
	let visibleTerminalJobs = $derived(
		terminalJobs.filter((job) => !dismissedHistoryIds.includes(job.id))
	);

	function dismissHistoryItem(jobId: string): void {
		dismissedHistoryIds = [...dismissedHistoryIds, jobId];
		try {
			localStorage.setItem(dismissedHistoryStorageKey, JSON.stringify(dismissedHistoryIds));
		} catch {
			return;
		}
	}

	function selectPluginInMap(job: InstallJob | InstallHistoryItem): void {
		const pluginId = job.pluginId || job.recipe?.identity.pluginId || job.recipe?.plugin.id;
		const repositoryUrl = job.recipe?.identity.repositoryUrl ?? job.recipe?.plugin.repositoryUrl;
		const plugins = readLibraryDiscoveryCache()?.plugins ?? [];
		const currentPlugin =
			plugins.find((plugin) => plugin.id === pluginId) ??
			(repositoryUrl
				? plugins.find(
						(plugin) =>
							plugin.repositoryUrl &&
							normalizeGithubRepositoryUrl(plugin.repositoryUrl) ===
								normalizeGithubRepositoryUrl(repositoryUrl)
					)
				: undefined);
		const selectedPluginId = currentPlugin?.id ?? pluginId;
		if (!selectedPluginId) return;

		const nodeId = `plugin:${selectedPluginId}`;
		libraryNavigationState.view = 'map';
		libraryNavigationState.searchQuery = '';
		libraryNavigationState.connectionFilterNodeId = null;
		libraryNavigationState.selectedNodeId = nodeId;
		libraryNavigationState.focusNodeId = nodeId;
		try {
			localStorage.setItem(HPM_STORAGE_KEYS.lastSelectedNode, nodeId);
		} catch {
			// Keep the in-memory selection even when browser storage is unavailable.
		}
		void goto(resolve('/'));
	}

	function normalizeActivityEvents(events: ActivityEvent[]): ActivityEvent[] {
		return events.flatMap((event) => {
			const legacyEvent = event as ActivityEvent & {
				title?: string;
				detail?: string;
				name?: string;
				message?: string;
			};
			const title = legacyEvent.title ?? legacyEvent.name;
			if (!title) return [];

			const detail = legacyEvent.detail ?? legacyEvent.message;
			return [{ ...event, title, ...(detail !== undefined ? { detail } : {}) }];
		});
	}

	const stageProgressRanges: Partial<Record<InstallDisplayStage, { start: number; end: number }>> =
		{
			preparing: { start: 0, end: 5 },
			downloading: { start: 5, end: 45 },
			resolving: { start: 45, end: 55 },
			'checking-out': { start: 55, end: 75 },
			installing: { start: 75, end: 95 },
			finalizing: { start: 95, end: 99 },
			complete: { start: 100, end: 100 }
		};

	function overallProgress(job: InstallJob): number {
		if (job.status === 'success') return 100;

		const stage = job.stage as InstallDisplayStage;
		const range = stageProgressRanges[stage];
		if (!range) return 0;

		const stagePercentage = Math.min(100, Math.max(0, job.percentage ?? 0));
		return Math.round(range.start + ((range.end - range.start) * stagePercentage) / 100);
	}

	function stageLabel(job: InstallJob | InstallHistoryItem): string {
		if (job.status === 'success') return '';
		if (job.status === 'error') return 'Installation failed';
		if (job.status === 'cancelled') return 'Installation cancelled';
		const stage = job.stage as InstallDisplayStage;
		switch (stage) {
			case 'preparing':
				return 'Preparing installation';
			case 'downloading':
				return `Downloading plugin${job.percentage !== undefined ? ` · ${job.percentage}%` : ''}`;
			case 'resolving':
				return `Resolving Git objects${job.percentage !== undefined ? ` · ${job.percentage}%` : ''}`;
			case 'checking-out':
				return `Checking out files${job.percentage !== undefined ? ` · ${job.percentage}%` : ''}`;
			case 'installing':
				return 'Installing plugin';
			case 'finalizing':
				return 'Finalizing installation';
			case 'complete':
				return '';
			default:
				return 'Installation in progress';
		}
	}

	function jobMessage(job: InstallJob | InstallHistoryItem): string {
		if (job.message) return job.message;
		if (job.status === 'success') return 'The installer completed successfully.';
		if (job.status === 'error') return 'The installer reported an error.';
		if (job.status === 'cancelled') return 'The installation was cancelled.';
		return 'Waiting for the installer to finish.';
	}

	function formatHistoryTimestamp(timestamp: string | undefined): string | undefined {
		if (!timestamp) return undefined;

		const date = new Date(timestamp);
		if (Number.isNaN(date.getTime())) return undefined;

		const months = [
			'JAN',
			'FEB',
			'MAR',
			'APR',
			'MAY',
			'JUN',
			'JUL',
			'AUG',
			'SEP',
			'OCT',
			'NOV',
			'DEC'
		];
		const hour = String(date.getHours()).padStart(2, '0');
		const minutes = String(date.getMinutes()).padStart(2, '0');
		const seconds = String(date.getSeconds()).padStart(2, '0');
		const day = String(date.getDate()).padStart(2, '0');
		const month = months[date.getMonth()];
		const year = String(date.getFullYear()).padStart(4, '0');

		return `${hour}:${minutes}:${seconds}, ${day} ${month} ${year}`;
	}

	function hasFolderTarget(job: InstallJob | InstallHistoryItem): job is (
		InstallJob | InstallHistoryItem
	) & {
		pluginId: string;
		destinationPath: string;
		installIds: [string, ...string[]];
	} {
		return Boolean(
			job.pluginId?.trim() && job.destinationPath?.trim() && job.installIds?.[0]?.trim()
		);
	}

	async function openJobFolder(job: InstallJob | InstallHistoryItem): Promise<void> {
		const pluginId = job.pluginId;
		const destinationPath = job.destinationPath;
		const installId = job.installIds?.[0];
		if (!pluginId || !destinationPath || !installId) return;

		delete folderActionErrors[job.id];
		folderActionStates[job.id] = 'pending';
		try {
			await runHoudiniPluginAction({
				action: 'open-install-destination',
				pluginId,
				installId,
				destinationPath,
				mode: job.status === 'working' ? 'open' : 'reveal'
			});
			folderActionStates[job.id] = 'success';
		} catch (error) {
			delete folderActionStates[job.id];
			folderActionErrors[job.id] =
				error instanceof Error ? error.message : 'Could not open the plugin folder.';
		}
	}
</script>

<section class="installs-page" aria-labelledby="installs-heading">
	<header class="page-heading">
		<div>
			<p class="eyebrow">Activity</p>
			<h1 id="installs-heading">Installs</h1>
		</div>
		<p class="progress-note">
			Overall progress is an estimate: Git's separate stage percentages are not a common
			whole-install unit. The second bar reports the current Git-process percentage or object
			counts, not whole-install progress or exact network bytes; steps without Git percentages use
			an indeterminate bar.
		</p>
	</header>

	<section class="active-section" aria-labelledby="active-heading">
		<div class="active-header">
			<h2 id="active-heading">In progress</h2>
		</div>
		{#if workingJobs.length > 0}
			<ol class="job-list" aria-label="Installation jobs in progress">
				{#each workingJobs as job (job.id)}
					<li class="job-card" data-status={job.status}>
						<div class="job-heading">
							<div class="job-title">
								<h2>{job.pluginName}</h2>
								<p>Version {job.version}</p>
							</div>
							<span class={`job-status ${job.status}`}>
								{#if job.status === 'working'}
									<span class="install-spinner" aria-hidden="true" data-testid="install-spinner"
									></span>
								{/if}
								{job.status}
							</span>
						</div>

						{#if job.installLabels.length}
							<p class="install-targets">Houdini installations: {job.installLabels.join(', ')}</p>
						{/if}

						<p class="job-stage" aria-live="polite">{stageLabel(job)}</p>
						{#if job.status === 'working'}
							<div class="overall-progress">
								<div class="overall-progress-label">
									<span>Estimated overall progress</span>
									<span>{overallProgress(job)}%</span>
								</div>
								<progress
									value={overallProgress(job)}
									max="100"
									aria-label={`Overall installation estimate for ${job.pluginName}`}
								></progress>
							</div>
						{/if}
						{#if job.status === 'working'}
							{#if job.percentage !== undefined}
								<progress
									value={job.percentage}
									max="100"
									aria-label={`Installation progress for ${job.pluginName}`}
								></progress>
							{:else if job.stage === 'preparing'}
								<progress
									value={0}
									max="100"
									aria-label={`Installation progress for ${job.pluginName}`}
								></progress>
							{:else}
								<progress aria-label={`Installation progress for ${job.pluginName}`}></progress>
							{/if}
						{/if}
						<p class="job-message" role={job.status === 'error' ? 'alert' : 'status'}>
							{jobMessage(job)}
						</p>

						<div class="job-footer">
							<time datetime={job.startedAt}>Started {job.startedAt}</time>
							<div class="job-actions">
								{#if job.pluginId?.trim()}
									<button
										type="button"
										class="icon-action-button plugin-map-button"
										aria-label={`View ${job.pluginName} in the activation map`}
										title="View in activation map"
										onclick={() => selectPluginInMap(job)}
									>
										<Package size={16} strokeWidth={1.8} aria-hidden="true" />
									</button>
								{/if}
								{#if job.status === 'working' && hasFolderTarget(job)}
									<button
										type="button"
										class="folder-button"
										aria-label={`Open installation destination for ${job.pluginName}`}
										title="Open installation destination"
										disabled={folderActionStates[job.id] === 'pending'}
										onclick={() => openJobFolder(job)}
									>
										{#if folderActionStates[job.id] === 'pending'}
											<span class="folder-action-spinner" aria-hidden="true"></span>
										{:else if folderActionStates[job.id] === 'success'}
											<svg
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												stroke-linejoin="round"
												aria-hidden="true"
											>
												<path d="m5 12 4 4L19 6" />
											</svg>
										{:else}
											<svg
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="1.8"
												stroke-linecap="round"
												stroke-linejoin="round"
												aria-hidden="true"
											>
												<path d="M3 7.5h7l2 2h9v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
												<path d="M3 7.5v-1a2 2 0 0 1 2-2h4l2 2h4" />
											</svg>
										{/if}
									</button>
									{#if folderActionStates[job.id]}
										<span
											class={[
												'folder-action-status',
												{
													'folder-action-success': folderActionStates[job.id] === 'success'
												}
											]}
											role="status"
										>
											{folderActionStates[job.id] === 'pending'
												? 'Opening folder…'
												: 'Folder opened'}
										</span>
									{/if}
								{/if}
								{#if job.status === 'working'}
									<button
										type="button"
										class="cancel-button"
										onclick={() => cancelInstallJob(job.id)}
									>
										Cancel {job.pluginName} installation
									</button>
								{:else if (job.status === 'error' || job.status === 'success') && hasInstallRecipe(job)}
									<button
										type="button"
										class="retry-button"
										onclick={() => retryInstallJob(job.id)}
									>
										{job.status === 'error' ? 'Retry' : 'Reinstall'}
									</button>
								{/if}
							</div>
						</div>
						{#if folderActionErrors[job.id]}
							<p class="job-action-error" role="alert">{folderActionErrors[job.id]}</p>
						{/if}
					</li>
				{/each}
			</ol>
		{:else}
			<p class="empty-state active-empty-state" role="status">
				{#if terminalJobs.length === 0}
					No installation jobs yet.
					<a href={resolve('/install')}>Configure an installation</a> to get started.
				{:else}
					No installations are currently in progress.
				{/if}
			</p>
		{/if}
	</section>

	{#if visibleTerminalJobs.length > 0}
		<section class="history-section" aria-labelledby="history-heading">
			<div class="history-header">
				<h2 id="history-heading">Installation history</h2>
				<p>{visibleTerminalJobs.length} {visibleTerminalJobs.length === 1 ? 'job' : 'jobs'}</p>
			</div>
			<ol class="history-list" aria-label="Installation history">
				{#each visibleTerminalJobs as job (job.id)}
					{@const formattedStartedAt = formatHistoryTimestamp(job.startedAt)}
					{@const formattedFinishedAt = formatHistoryTimestamp(job.finishedAt)}
					<li class="history-item" data-status={job.status}>
						<div class="history-content">
							<div class="history-title">
								<h3>{job.pluginName}</h3>
								<span class={`job-status ${job.status}`}>{job.status}</span>
							</div>
							{#if job.version}
								<p class="history-summary">Version {job.version}</p>
							{/if}
							{#if job.installLabels.length}
								<p class="history-targets">
									Houdini installations: {job.installLabels.join(', ')}
								</p>
							{/if}
							{#if job.status === 'success' && job.destinationPath}
								<div class="history-destination-row">
									<span class="history-destination-label">Destination</span>
									<code class="history-destination">{job.destinationPath}</code>
									{#if hasFolderTarget(job)}
										<button
											type="button"
											class="folder-button"
											aria-label={`Reveal ${job.pluginName} plugin folder`}
											title="Reveal plugin folder"
											disabled={folderActionStates[job.id] === 'pending'}
											onclick={() => openJobFolder(job)}
										>
											{#if folderActionStates[job.id] === 'pending'}
												<span class="folder-action-spinner" aria-hidden="true"></span>
											{:else if folderActionStates[job.id] === 'success'}
												<svg
													viewBox="0 0 24 24"
													fill="none"
													stroke="currentColor"
													stroke-width="2"
													stroke-linecap="round"
													stroke-linejoin="round"
													aria-hidden="true"
												>
													<path d="m5 12 4 4L19 6" />
												</svg>
											{:else}
												<svg
													viewBox="0 0 24 24"
													fill="none"
													stroke="currentColor"
													stroke-width="1.8"
													stroke-linecap="round"
													stroke-linejoin="round"
													aria-hidden="true"
												>
													<path d="M3 7.5h7l2 2h9v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
													<path d="M3 7.5v-1a2 2 0 0 1 2-2h4l2 2h4" />
												</svg>
											{/if}
										</button>
										{#if folderActionStates[job.id]}
											<span
												class={[
													'folder-action-status',
													{
														'folder-action-success': folderActionStates[job.id] === 'success'
													}
												]}
												role="status"
											>
												{folderActionStates[job.id] === 'pending'
													? 'Revealing folder…'
													: 'Folder opened'}
											</span>
										{/if}
									{/if}
								</div>
							{/if}
							{#if job.status !== 'success' && job.message}
								<p class="history-message" role={job.status === 'error' ? 'alert' : 'status'}>
									{job.message}
								</p>
							{/if}
						</div>
						<div class="history-footer">
							<div class="history-timestamps">
								{#if formattedStartedAt && job.startedAt}
									<time datetime={job.startedAt}>Started {formattedStartedAt}</time>
								{/if}
								{#if formattedFinishedAt && job.finishedAt}
									<time datetime={job.finishedAt}>Finished {formattedFinishedAt}</time>
								{/if}
							</div>
							<div class="job-actions">
								{#if job.pluginId?.trim()}
									<button
										type="button"
										class="icon-action-button plugin-map-button"
										aria-label={`View ${job.pluginName} in the activation map`}
										title="View in activation map"
										onclick={() => selectPluginInMap(job)}
									>
										<Package size={16} strokeWidth={1.8} aria-hidden="true" />
									</button>
								{/if}
								{#if job.status === 'success' && hasInstallRecipe(job)}
									<button
										type="button"
										class="retry-button"
										onclick={() => retryInstallJob(job.id)}
									>
										Reinstall
									</button>
								{:else if job.status === 'error' && hasInstallRecipe(job)}
									<button
										type="button"
										class="retry-button"
										onclick={() => retryInstallJob(job.id)}
									>
										Retry
									</button>
								{/if}
								<button
									type="button"
									class="icon-action-button dismiss-button"
									aria-label={`Dismiss ${job.pluginName} installation from this view`}
									title="Dismiss from installs"
									onclick={() => dismissHistoryItem(job.id)}
								>
									<X size={16} strokeWidth={1.8} aria-hidden="true" />
								</button>
							</div>
						</div>
						{#if folderActionErrors[job.id]}
							<p class="job-action-error" role="alert">{folderActionErrors[job.id]}</p>
						{/if}
					</li>
				{/each}
			</ol>
		</section>
	{/if}
</section>

<style>
	.installs-page {
		width: min(1180px, calc(100% - 32px));
		margin: 24px auto;
		color: var(--text);
	}

	.page-heading {
		display: flex;
		align-items: end;
		justify-content: space-between;
		gap: 24px;
		margin-bottom: 20px;
	}

	.eyebrow {
		margin: 0 0 5px;
		color: var(--accent-orange);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	h1,
	h2,
	p {
		margin-top: 0;
	}

	h1 {
		margin-bottom: 0;
		font-size: 24px;
	}

	.progress-note {
		max-width: 470px;
		margin-bottom: 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.6;
	}

	.empty-state,
	.job-card {
		border: 1px solid var(--line);
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.025);
	}

	.empty-state {
		padding: 18px;
		color: var(--text-muted);
	}

	.empty-state a {
		color: var(--text);
		font-weight: 600;
	}

	.active-header {
		margin-bottom: 8px;
	}

	.active-header h2 {
		margin-bottom: 0;
		font-size: 15px;
	}

	.active-empty-state {
		display: flex;
		box-sizing: border-box;
		min-height: 176px;
		align-items: center;
		justify-content: center;
		gap: 4px;
		margin: 0;
		padding: 18px;
		text-align: center;
	}

	.job-list {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.history-section {
		margin-top: 24px;
	}

	.history-header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 8px;
	}

	.history-header h2 {
		margin-bottom: 0;
		font-size: 15px;
	}

	.history-header p {
		margin-bottom: 0;
		color: var(--text-muted);
		font-size: 11px;
	}

	.history-list {
		display: grid;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.history-item {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		justify-content: space-between;
		gap: 10px 18px;
		padding: 11px 14px;
		border: 1px solid var(--line);
		border-radius: 7px;
		background: rgba(255, 255, 255, 0.015);
	}

	.history-item[data-status='success'] {
		border-color: rgba(57, 155, 130, 0.55);
	}

	.history-item[data-status='error'] {
		border-color: rgba(228, 110, 88, 0.55);
	}

	.history-item[data-status='cancelled'] {
		border-color: rgba(113, 130, 124, 0.45);
	}

	.history-content {
		min-width: 0;
	}

	.history-title {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.history-title h3 {
		margin: 0;
		font-size: 13px;
		line-height: 1.35;
	}

	.history-summary,
	.history-targets,
	.history-message {
		margin: 3px 0 0;
		color: var(--text-muted);
		font-size: 11px;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.history-message[role='alert'] {
		color: #ffb09f;
	}

	.history-destination-row {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 5px;
	}

	.history-destination-label {
		flex: 0 0 auto;
		color: var(--text-muted);
		font-size: 10px;
	}

	.history-destination {
		flex: 1 1 200px;
		min-width: 0;
		color: var(--text);
		font: inherit;
		overflow-wrap: anywhere;
	}

	.history-footer {
		display: flex;
		align-items: flex-end;
		flex-direction: column;
		gap: 7px;
	}

	.history-timestamps {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 4px 12px;
	}

	.history-footer time {
		color: var(--text-muted);
		font-size: 10px;
		white-space: nowrap;
	}

	.job-card {
		padding: 16px;
	}

	.job-heading,
	.job-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.job-title h2 {
		margin-bottom: 4px;
		font-size: 15px;
	}

	.job-title p,
	.install-targets,
	.job-message,
	.job-footer {
		color: var(--text-muted);
		font-size: 12px;
	}

	.job-title p,
	.install-targets,
	.job-stage,
	.job-message {
		margin-bottom: 8px;
	}

	.job-status {
		flex: 0 0 auto;
		padding: 4px 8px;
		border: 1px solid var(--line);
		border-radius: 999px;
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		text-transform: uppercase;
	}

	.job-status.working {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border-color: rgba(228, 110, 88, 0.55);
		color: #ffb09f;
	}

	.install-spinner {
		width: 10px;
		height: 10px;
		border: 1px solid currentColor;
		border-top-color: transparent;
		border-radius: 50%;
		animation: install-spinner-rotation 0.8s linear infinite;
	}

	@keyframes install-spinner-rotation {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.install-spinner,
		.folder-action-spinner {
			animation: none;
		}
	}

	.job-status.success {
		border-color: rgba(57, 155, 130, 0.55);
		color: #8bd1bb;
	}

	.job-status.error {
		border-color: rgba(228, 110, 88, 0.55);
		color: #ffb09f;
	}

	.job-status.cancelled {
		color: var(--text-dim);
	}

	.job-stage {
		color: var(--text);
		font-size: 12px;
		font-weight: 600;
	}

	.overall-progress {
		margin-top: 6px;
	}

	.overall-progress-label {
		display: flex;
		justify-content: space-between;
		color: var(--text-muted);
		font-size: 10px;
	}

	progress {
		display: block;
		width: 100%;
		height: 5px;
		margin: 10px 0;
		accent-color: var(--accent-orange);
	}

	.job-message {
		line-height: 1.55;
		overflow-wrap: anywhere;
	}

	.job-footer {
		flex-wrap: wrap;
		margin-top: 10px;
	}

	time {
		font-size: 10px;
	}

	.job-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.folder-button,
	.icon-action-button,
	.cancel-button,
	.retry-button {
		border: 1px solid var(--line);
		border-radius: 5px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
		font: inherit;
		font-size: 11px;
	}

	.folder-button {
		display: inline-grid;
		width: 30px;
		height: 28px;
		padding: 5px;
		place-items: center;
	}

	.icon-action-button {
		display: inline-grid;
		width: 30px;
		height: 28px;
		padding: 5px;
		place-items: center;
	}

	.folder-button:disabled {
		cursor: wait;
		opacity: 0.7;
	}

	.folder-button svg {
		width: 17px;
		height: 17px;
	}

	.folder-action-spinner {
		width: 14px;
		height: 14px;
		border: 1.5px solid currentColor;
		border-top-color: transparent;
		border-radius: 50%;
		animation: install-spinner-rotation 0.8s linear infinite;
	}

	.folder-action-status {
		color: #ffb09f;
		font-size: 10px;
		white-space: nowrap;
	}

	.folder-action-status.folder-action-success {
		color: #8bd1bb;
	}

	.cancel-button {
		padding: 6px 9px;
	}

	.retry-button {
		padding: 6px 9px;
	}

	.job-action-error {
		margin: 8px 0 0;
		color: #ffb09f;
		font-size: 12px;
		line-height: 1.5;
	}

	.folder-button:hover,
	.folder-button:focus-visible,
	.icon-action-button:hover,
	.icon-action-button:focus-visible,
	.cancel-button:hover,
	.cancel-button:focus-visible,
	.retry-button:hover,
	.retry-button:focus-visible {
		border-color: rgba(228, 110, 88, 0.6);
		color: #ffb09f;
		outline: none;
	}

	@media (max-width: 640px) {
		.page-heading {
			align-items: flex-start;
			flex-direction: column;
			gap: 10px;
		}

		.job-heading,
		.job-footer {
			align-items: flex-start;
		}

		.job-footer {
			flex-direction: column;
		}

		.history-footer {
			width: 100%;
			align-items: flex-start;
			justify-content: space-between;
		}

		.history-item {
			grid-template-columns: minmax(0, 1fr);
		}

		.history-timestamps {
			justify-content: flex-start;
		}
	}
</style>
