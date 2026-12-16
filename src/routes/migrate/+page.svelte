<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import AppHeader from '#lib/AppHeader.svelte';
	import Tooltip from '#lib/Tooltip.svelte';
	import PluginMigratorPage from '#lib/plugin-migrator/PluginMigratorPage.svelte';
	import { recordActivityEvent } from '#lib/activity/activity-history.svelte.ts';
	import { getActivityHistoryRetention } from '#lib/settings/activity-settings.svelte.ts';
	import type { ActivityEvent, ActivityEventStatus } from '#lib/activity/types.ts';
	import type {
		HoudiniDiscoveryResponse,
		HoudiniPluginMigrationRequest
	} from '#lib/houdini/types.ts';
	import {
		clearHoudiniDiscoveryCache,
		fetchHoudiniDiscovery,
		fetchHoudiniDiscoverySnapshot,
		runHoudiniPluginAction
	} from '#lib/houdini/client.ts';
	import {
		readLibraryDiscoveryCache,
		setLibraryDiscoveryCache,
		migrateNavigationState,
		persistMigrateNavigationState
	} from '#lib/library-state.svelte.ts';

	type MigrationState = 'idle' | 'working' | 'success' | 'error';

	const initialDiscovery = readLibraryDiscoveryCache();
	let discovery = $state<HoudiniDiscoveryResponse | null>(initialDiscovery);
	let loading = $state(initialDiscovery === null);
	let loadError = $state('');
	let migrationState = $state<MigrationState>(migrateNavigationState.migrationState);
	let migrationMessage = $state(migrateNavigationState.migrationMessage);

	$effect(() => {
		migrateNavigationState.migrationState = migrationState;
		migrateNavigationState.migrationMessage = migrationMessage;
		persistMigrateNavigationState({
			...migrateNavigationState,
			migrationState,
			migrationMessage
		});
	});

	onDestroy(persistMigrateNavigationState);

	onMount(() => {
		void loadDiscovery();
	});

	async function loadDiscovery() {
		loading = !discovery;
		loadError = '';
		try {
			const saved = await fetchHoudiniDiscoverySnapshot();
			const next = saved ?? (await fetchHoudiniDiscovery());
			discovery = next;
			setLibraryDiscoveryCache(next);
		} catch (error) {
			loadError =
				error instanceof Error ? error.message : 'Unable to load Houdini plugin configuration.';
		} finally {
			loading = false;
		}
	}

	async function refreshDiscovery() {
		loadError = '';
		try {
			await clearHoudiniDiscoveryCache();
			const next = await fetchHoudiniDiscovery();
			discovery = next;
			setLibraryDiscoveryCache(next);
		} catch (error) {
			loadError =
				error instanceof Error ? error.message : 'Unable to refresh Houdini plugin configuration.';
		}
	}

	function recordActivity(
		status: ActivityEventStatus,
		title: string,
		detail: string,
		kind: ActivityEvent['kind'] = 'migration'
	) {
		recordActivityEvent({ kind, status, title, detail }, getActivityHistoryRetention());
	}

	async function migratePlugins(request: HoudiniPluginMigrationRequest) {
		if (migrationState === 'working') return;
		migrationState = 'working';
		migrationMessage = '';
		try {
			const result = await runHoudiniPluginAction(request);
			if (result.discovery) {
				discovery = result.discovery;
				setLibraryDiscoveryCache(result.discovery);
			}
			migrationState = 'success';
			migrationMessage = result.message;
			recordActivity(
				'success',
				'Plugin config migration complete',
				`${request.sources.length} plugin${request.sources.length === 1 ? '' : 's'} migrated`
			);
		} catch (error) {
			migrationState = 'error';
			migrationMessage = error instanceof Error ? error.message : 'Plugin config migration failed.';
			recordActivity('error', 'Plugin config migration failed', migrationMessage);
		}
	}

	function closeMigrator() {
		if (migrationState === 'working') return;
		void goto(resolve(''), { replace: false });
	}
</script>

<svelte:head>
	<title>HPM / Plugin Migrator</title>
	<meta
		name="description"
		content="Move or copy Houdini package configs between Houdini installations."
	/>
</svelte:head>

<div class="page-shell px-3.5 pb-4 sm:px-6 lg:px-10">
	<Tooltip />
	<AppHeader activeSection="migrate" />

	<main class="page-main">
		{#if loading}
			<div class="loading-state" role="status">Loading Houdini installs...</div>
		{:else if loadError}
			<div class="error-state" role="alert">
				<strong>Unable to load the Plugin Migrator.</strong>
				<p>{loadError}</p>
				<button type="button" onclick={() => void loadDiscovery()}>Retry</button>
			</div>
		{:else if discovery}
			<PluginMigratorPage
				plugins={discovery.plugins}
				installs={discovery.installs}
				targets={discovery.targets}
				{migrationState}
				message={migrationMessage}
				onClose={closeMigrator}
				onMigrate={(request) => void migratePlugins(request)}
				onRefresh={refreshDiscovery}
			/>
		{:else}
			<div class="error-state" role="alert">
				<strong>No Houdini discovery data is available.</strong>
				<button type="button" onclick={() => void loadDiscovery()}>Retry</button>
			</div>
		{/if}
	</main>
</div>

<style>
	.page-shell {
		box-sizing: border-box;
		display: flex;
		height: 100dvh;
		min-height: 0;
		flex-direction: column;
		overflow-x: hidden;
	}

	:global(.app-shell.has-activity-footer) .page-shell {
		height: calc(100dvh - var(--activity-footer-height));
	}

	.page-main {
		display: flex;
		min-height: 0;
		flex: 1 1 auto;
		flex-direction: column;
		width: 100%;
	}

	.loading-state,
	.error-state {
		display: grid;
		min-height: 260px;
		place-content: center;
		gap: 8px;
		text-align: center;
		color: var(--text-muted);
	}

	.error-state strong {
		color: var(--text);
	}

	.error-state p {
		margin: 0;
	}

	.error-state button {
		justify-self: center;
		margin-top: 8px;
		padding: 7px 10px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: transparent;
		color: var(--text);
		cursor: pointer;
	}
</style>
