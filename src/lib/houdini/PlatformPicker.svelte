<script lang="ts">
	import { Globe, Monitor, Apple, Terminal, AppWindow } from '@lucide/svelte';
	let { value = $bindable(), current }: { value: string; current?: string } = $props();
	const name = $props.id();
	let platforms = $derived([
		{ id: '', label: current ? 'Auto' : 'Any OS', icon: current ? Monitor : Globe },
		{ id: 'windows', label: 'Windows', icon: AppWindow },
		{ id: 'linux', label: 'Linux', icon: Terminal },
		{ id: 'macos', label: 'macOS', icon: Apple }
	]);
</script>

<fieldset>
	<legend
		>{current ? 'Preview OS' : 'Operating system'}{current && !value ? ' · ' + current : ''}</legend
	>
	<div>
		{#each platforms as item (item.id)}
			<label
				><input type="radio" {name} value={item.id} bind:group={value} /><item.icon
					size={17}
					aria-hidden="true"
				/>{item.label}</label
			>
		{/each}
	</div>
</fieldset>

<style>
	fieldset {
		padding: 0;
		border: none;
		min-width: 0;
		margin: 0;
	}
	legend {
		font-size: 0.8rem;
		color: var(--text-muted);
		margin-bottom: 0.25rem;
	}
	div {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0.25rem;
	}
	label {
		display: grid;
		justify-items: center;
		gap: 0.15rem;
		cursor: pointer;
		color: var(--text-muted);
		background: transparent;
		font-size: 0.71rem;
		padding: 0.32rem 0.18rem;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		position: relative;
		transition:
			background 140ms,
			border-color 140ms;
	}
	input {
		position: absolute;
		opacity: 0;
		width: 100%;
		height: 100%;
		cursor: inherit;
	}
	label:has(input:enabled):hover {
		border-color: var(--accent-orange);
		background: var(--hpm-hover-bg-strong);
	}
	label:has(:checked) {
		background: var(--accent-orange);
		color: var(--page);
		border-color: var(--accent-orange);
	}
	label:has(input:checked:enabled):hover {
		background: color-mix(in srgb, var(--accent-orange), white 14%);
	}
	label:has(:enabled):active {
		filter: brightness(0.85);
	}
	label:has(:focus-visible) {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
	label:has(:disabled) {
		opacity: 0.55;
		cursor: default;
	}
</style>
