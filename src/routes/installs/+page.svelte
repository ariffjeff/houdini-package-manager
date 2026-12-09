<script lang="ts">
	import AppHeader from '$lib/AppHeader.svelte';
	import InstallsPage from '$lib/plugin-install/InstallsPage.svelte';
	import Tooltip from '$lib/Tooltip.svelte';
</script>

<svelte:head>
	<title>HPM / Installs</title>
	<meta
		name="description"
		content="Track active Houdini plugin installations and review completed installation jobs."
	/>
</svelte:head>

<div class="page-shell px-3.5 pb-4 sm:px-6 lg:px-10">
	<Tooltip />
	<AppHeader activeSection="installs" />

	<main class="page-main">
		<InstallsPage />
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
