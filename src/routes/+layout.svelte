<script lang="ts">
	import { onMount } from 'svelte';
	import { navigating, page } from '$app/state';
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import ActivityConsole from '#lib/activity/ActivityConsole.svelte';
	import {
		activityHistoryState,
		initializeActivityHistory
	} from '#lib/activity/activity-history.svelte.ts';
	import {
		getActivityHistoryRetention,
		initializeActivitySettings
	} from '#lib/settings/activity-settings.svelte.ts';
	import SettingsDialog from '#lib/settings/SettingsDialog.svelte';
	import { shouldShowActivityFooter } from '#lib/activity/activity-footer.ts';

	let { children } = $props();
	let showActivityFooter = $derived(shouldShowActivityFooter(page.url.pathname));

	onMount(() => {
		initializeActivitySettings();
		initializeActivityHistory(getActivityHistoryRetention());
	});
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>
{#if navigating.to}<div class="route-progress" role="status">
		<progress aria-label="Opening page"></progress><span
			>Opening {navigating.to.url.pathname.split('/').filter(Boolean).at(-1) || 'Library'}…</span
		>
	</div>{/if}
<div class={['app-shell', { 'has-activity-footer': showActivityFooter }]}>
	<div class="app-content">
		{@render children()}
	</div>
	{#if showActivityFooter}
		<footer class="activity-footer" aria-label="Recent activity">
			<ActivityConsole events={activityHistoryState.events} />
		</footer>
	{/if}
</div>
<SettingsDialog />

<style>
	.route-progress {
		position: fixed;
		inset: 0 0 auto;
		pointer-events: none;
		z-index: 10000;
		color: var(--text);
		font-size: 0.82rem;
	}
	.route-progress progress {
		display: block;
		width: 100%;
		height: 4px;
		accent-color: var(--accent-orange);
	}
	.route-progress span {
		position: absolute;
		right: 1.25rem;
		top: 0.55rem;
		background: var(--page);
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		padding: 0.35rem 0.75rem;
	}
	@media (prefers-reduced-motion: reduce) {
		.route-progress progress {
			visibility: hidden;
		}
	}
	.app-shell {
		display: flex;
		min-height: 100dvh;
		flex-direction: column;
	}

	.app-shell.has-activity-footer {
		--activity-footer-height: 44px;
		height: 100dvh;
	}

	.app-content {
		flex: 1 0 auto;
	}

	.app-shell.has-activity-footer .app-content {
		min-height: 0;
		flex: 1 1 auto;
		overflow-y: auto;
	}

	.activity-footer {
		box-sizing: border-box;
		height: var(--activity-footer-height);
		flex: 0 0 var(--activity-footer-height);
		padding: 0 24px 12px;
		border-top: 1px solid var(--line);
		background: rgba(10, 16, 18, 0.72);
	}

	@media (max-width: 560px) {
		.activity-footer {
			padding-right: 16px;
			padding-left: 16px;
		}
	}
</style>
