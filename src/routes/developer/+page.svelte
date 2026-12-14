<script lang="ts">
	import AppHeader from '#lib/AppHeader.svelte';
	import DeveloperPage from '#lib/plugin-discovery/DeveloperPage.svelte';
	import Tooltip from '#lib/Tooltip.svelte';
</script>

<svelte:head>
	<title>HPM / Developer</title>
	<meta
		name="description"
		content="Create and manage Houdini package config manifests for local plugin development."
	/>
</svelte:head>

<div class="page-shell px-3.5 pb-4 sm:px-6 lg:px-10">
	<Tooltip />
	<AppHeader activeSection="developer" />

	<main class="page-main">
		<DeveloperPage />
	</main>
</div>

<style>
	.page-shell {
		min-height: 100dvh;
		overflow-x: hidden;
	}

	:global(.app-shell.has-activity-footer) .page-shell {
		min-height: calc(100dvh - var(--activity-footer-height));
	}

	.page-main {
		width: 100%;
	}
</style>
