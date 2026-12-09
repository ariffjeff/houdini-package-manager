<script lang="ts">
	import { resolve } from '$app/paths';
	import { cancelInstallJob, installJobsState, type InstallJob } from './install-jobs.svelte';

	let jobs = $derived(
		[...installJobsState.jobs].sort(
			(left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt)
		)
	);

	function stageLabel(job: InstallJob): string {
		if (job.status === 'success') return 'Installation completed';
		if (job.status === 'error') return 'Installation failed';
		if (job.status === 'cancelled') return 'Installation cancelled';
		switch (job.stage) {
			case 'downloading':
				return `Downloading plugin${job.percentage !== undefined ? ` · ${job.percentage}%` : ''}`;
			case 'resolving':
				return `Resolving Git objects${job.percentage !== undefined ? ` · ${job.percentage}%` : ''}`;
			case 'checking-out':
				return `Checking out files${job.percentage !== undefined ? ` · ${job.percentage}%` : ''}`;
			case 'finalizing':
				return 'Finalizing installation';
			default:
				return 'Installing';
		}
	}

	function jobMessage(job: InstallJob): string {
		if (job.message) return job.message;
		if (job.status === 'success') return 'The installer completed successfully.';
		if (job.status === 'error') return 'The installer reported an error.';
		if (job.status === 'cancelled') return 'The installation was cancelled.';
		return 'Waiting for the installer to finish.';
	}
</script>

<section class="installs-page" aria-labelledby="installs-heading">
	<header class="page-heading">
		<div>
			<p class="eyebrow">Activity</p>
			<h1 id="installs-heading">Installs</h1>
		</div>
		<p class="progress-note">
			Git reports object-count progress for transfer and checkout, not exact network bytes or a
			whole-install percentage. Other install steps use an indeterminate bar.
		</p>
	</header>

	{#if jobs.length === 0}
		<p class="empty-state" role="status">
			No installation jobs yet. <a href={resolve('/install')}>Configure an installation</a> to get started.
		</p>
	{:else}
		<ol class="job-list" aria-label="Installation jobs">
			{#each jobs as job (job.id)}
				<li class="job-card" data-status={job.status}>
					<div class="job-heading">
						<div class="job-title">
							<h2>{job.pluginName}</h2>
							<p>Version {job.version}</p>
						</div>
						<span class={`job-status ${job.status}`}>{job.status}</span>
					</div>

					{#if job.installLabels.length}
						<p class="install-targets">Houdini installations: {job.installLabels.join(', ')}</p>
					{/if}

					<p class="job-stage" aria-live="polite">{stageLabel(job)}</p>
					{#if job.status === 'working'}
						{#if job.percentage !== undefined}
							<progress
								value={job.percentage}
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
						{#if job.status === 'working'}
							<button type="button" class="cancel-button" onclick={() => cancelInstallJob(job.id)}>
								Cancel {job.pluginName} installation
							</button>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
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

	.job-list {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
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
		border-color: rgba(228, 110, 88, 0.55);
		color: #ffb09f;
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

	.cancel-button {
		padding: 6px 9px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
		font: inherit;
		font-size: 11px;
	}

	.cancel-button:hover,
	.cancel-button:focus-visible {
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
	}
</style>
