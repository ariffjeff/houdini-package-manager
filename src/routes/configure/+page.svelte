<script lang="ts">
	import AppHeader from '#lib/AppHeader.svelte';
	import PluginDiscoveryPage from '#lib/plugin-discovery/PluginDiscoveryPage.svelte';
	import Tooltip from '#lib/Tooltip.svelte';
</script>

<svelte:head>
	<title>HPM / Configure Plugin</title>
	<meta
		name="description"
		content="Configure a Houdini plugin package and review its manifest before installation."
	/>
</svelte:head>

<div class="page-shell px-3.5 pb-4 sm:px-6 lg:px-10">
	<Tooltip />
	<AppHeader activeSection="configure" />

	<main class="page-main">
		<PluginDiscoveryPage mode="configure" />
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
</style>
