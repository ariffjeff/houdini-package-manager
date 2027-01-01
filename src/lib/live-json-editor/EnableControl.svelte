<script lang="ts">
	import ChoiceButtons from './ChoiceButtons.svelte';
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
	// An unrestricted condition serializes to true while the builder stays open.
	let emptyCondition = $state(false);
	let mode = $derived(
		typeof value === 'boolean'
			? value
				? emptyCondition
					? 'condition'
					: 'on'
				: 'off'
			: readTargetRule(value)
				? 'condition'
				: 'custom'
	);
	const modes = [
		{ value: 'on', label: 'Enabled' },
		{ value: 'off', label: 'Disabled' },
		{ value: 'condition', label: 'Conditional' }
	] as const;
</script>

<ChoiceButtons
	label="Load package"
	options={modes}
	selected={mode}
	{disabled}
	onchoose={(choice) => {
		emptyCondition = choice === 'condition' && value === true;
		mode = choice;
		if (choice !== 'condition') onchange(choice === 'on');
	}}
/>
{#if mode === 'condition'}
	<details open>
		<summary>Enable condition</summary>
		<p>Changes update the JSON immediately. Selected draft targets still apply.</p>
		<HoudiniCondition
			{versions}
			{disabled}
			live
			expression={value}
			onapply={(expr) => {
				emptyCondition = !expr;
				onchange(expr || true);
			}}
		/>
	</details>{:else if mode === 'custom'}<p>
		Use Package JSON to edit this rule. Selecting a new condition will replace it.
	</p>
	<code>{JSON.stringify(value)}</code>{/if}

<style>
	summary {
		cursor: pointer;
		margin-top: 0.6rem;
		color: var(--text);
		font-size: 0.85rem;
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
