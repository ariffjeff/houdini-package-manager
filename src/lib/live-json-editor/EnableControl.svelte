<script lang="ts">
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
	let mode = $derived(typeof value === 'boolean' ? (value ? 'on' : 'off') : 'condition');
</script>

<label
	>Load package
	<select
		{disabled}
		value={mode}
		onchange={(event) => {
			const choice = event.currentTarget.value;
			mode = choice;
			if (choice !== 'condition') onchange(choice === 'on');
		}}
	>
		<option value="on">Enabled</option><option value="off">Disabled</option>
		<option value="condition">Conditional</option>
	</select>
</label>
{#if mode === 'condition'}
	<p>Current rule <code>{JSON.stringify(value)}</code></p>
	<p>
		Set a new rule below or edit the expression in Package JSON. Selected draft targets still apply.
	</p>
	<HoudiniCondition {versions} {disabled} action="Set enable condition" onapply={onchange} />
{/if}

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
