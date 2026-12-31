<script lang="ts">
	import { readTargetRule } from '../houdini/package-evaluation';
	import HoudiniCondition from '../houdini/HoudiniCondition.svelte';
	let {
		value,
		versions,
		disabled,
		onchange
	}: {
		value: unknown;
		versions: string[];
		disabled: boolean;
		onchange: (value: boolean | string) => void;
	} = $props();
	let mode = $derived(
		typeof value === 'boolean'
			? value
				? 'on'
				: 'off'
			: readTargetRule(value)
				? 'condition'
				: 'custom'
	);
</script>

<label
	>Load package
	<select
		{disabled}
		value={mode}
		onchange={(event) => {
			const choice = event.currentTarget.value;
			mode = choice;
			if (choice === 'on' || choice === 'off') onchange(choice === 'on');
		}}
	>
		<option value="on">Enabled</option><option value="off">Disabled</option>
		<option value="condition">Conditional</option>
		{#if typeof value !== 'boolean' && !readTargetRule(value)}<option value="custom"
				>Custom JSON rule</option
			>{/if}</select
	>
</label>
{#if mode === 'condition'}
	<p>Current rule <code>{JSON.stringify(value)}</code></p>
	<p>Changes update the JSON immediately. Selected draft targets still apply.</p>
	<HoudiniCondition
		{versions}
		{disabled}
		live
		expression={value}
		onapply={(expr) => onchange(expr || true)}
	/>
{:else if mode === 'custom'}<p>
		Use Package JSON to edit this rule. Selecting a new condition will replace it.
	</p>
	<code>{JSON.stringify(value)}</code>{/if}

<style>
	label {
		display: grid;
		gap: 0.35rem;
		font-size: 0.82rem;
	}
	select {
		padding: 0.5rem;
		border: 1px solid var(--line-strong);
		background: var(--page);
		color: var(--text);
		border-radius: 6px;
	}
	select:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
	p {
		font-size: 0.8rem;
		overflow-wrap: anywhere;
		margin: 0.4rem 0;
	}
	code {
		color: var(--text);
	}
</style>
