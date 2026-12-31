<script lang="ts" generics="T extends string">
	let {
		label,
		options,
		selected,
		disabled,
		onchoose
	}: {
		label: string;
		options: readonly { value: T; label: string }[];
		selected: string;
		disabled: boolean;
		onchoose: (value: T) => void;
	} = $props();
</script>

<div role="group" aria-label={label}>
	{#each options as option (option.value)}
		<button
			type="button"
			{disabled}
			aria-pressed={selected === option.value}
			onclick={() => onchoose(option.value)}>{option.label}</button
		>
	{/each}
</div>

<style>
	div {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	button {
		flex: 1 0 auto;
		font-size: 0.8rem;
		font-weight: 600;
		padding: 0.44rem 0.55rem;
		border-radius: 5px;
		border: 1px solid var(--line-strong);
		background: transparent;
		color: var(--text-muted);
		transition:
			background 140ms,
			border-color 140ms,
			color 140ms;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		border-color: var(--accent-orange);
		background: var(--hpm-hover-bg-strong);
		color: var(--text);
	}
	button[aria-pressed='true'] {
		background: var(--accent-orange);
		color: var(--page);
		border-color: var(--accent-orange);
	}
	button[aria-pressed='true']:hover:not(:disabled) {
		background: color-mix(in srgb, var(--accent-orange), white 15%);
		color: var(--page);
	}
	button:active:not(:disabled) {
		filter: brightness(0.86);
	}
	button:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
	button:disabled {
		cursor: default;
		opacity: 0.5;
	}
</style>
