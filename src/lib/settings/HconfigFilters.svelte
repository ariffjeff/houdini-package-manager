<script lang="ts">
	import { filterKeys, filterLabels, defaults, hconfigFilters } from './hconfig-settings.svelte';
	let {
		filters = $bindable(),
		local = false,
		onchange
	}: { filters: typeof defaults; local?: boolean; onchange?: () => void } = $props();
	function setAll(suppressed?: boolean) {
		const baseline = local ? hconfigFilters : defaults;
		for (const key of filterKeys) filters[key] = suppressed ?? baseline[key];
		onchange?.();
	}
</script>

<div class="options">
	<div class="actions">
		<button type="button" onclick={() => setAll(false)}>Show all</button>
		<button type="button" onclick={() => setAll(true)}>Clear all</button>
		<button type="button" onclick={() => setAll()}
			>{local ? 'Reset to global settings' : 'Reset to defaults'}</button
		>
	</div>
	{#each filterKeys as key (key)}
		<label
			><input
				type="checkbox"
				checked={!filters[key]}
				onchange={(event) => {
					filters[key] = !event.currentTarget.checked;
					onchange?.();
				}}
			/>{filterLabels[key]}</label
		>
	{/each}
</div>

<style>
	.options {
		display: grid;
		gap: 0.65rem;
		font-size: 0.875rem;
		min-width: 0;
	}
	label,
	.actions {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.actions {
		flex-wrap: wrap;
	}
	label,
	button {
		cursor: pointer;
	}
	input {
		accent-color: var(--accent-orange);
	}
	button {
		font: inherit;
		font-size: 0.8rem;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: var(--surface);
		color: var(--text);
		padding: 0.35rem 0.5rem;
	}
	button:hover,
	button:focus-visible {
		border-color: var(--accent-orange);
	}
	button:active {
		filter: brightness(0.8);
	}
</style>
