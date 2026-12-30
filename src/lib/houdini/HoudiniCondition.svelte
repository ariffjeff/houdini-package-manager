<script lang="ts">
	import { targetExpression } from './package-evaluation';
	let {
		versions = [],
		action = 'Use condition',
		disabled = false,
		onapply
	}: {
		versions?: string[];
		action?: string;
		disabled?: boolean;
		onapply: (expression: string) => void;
	} = $props();
	const uid = $props.id();
	let minimum = $state(''),
		maximum = $state(''),
		excludeMin = $state(false),
		excludeMax = $state(false),
		os = $state(''),
		compiler = $state('');
	let result = $derived.by(() => {
		try {
			return {
				expression: targetExpression({
					minimum: minimum.trim(),
					maximum: maximum.trim(),
					excludeMin,
					excludeMax,
					os,
					compiler: compiler.trim()
				})
			};
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
</script>

<fieldset class="builder" {disabled}>
	<legend>Houdini condition</legend>
	<datalist id={uid}
		>{#each versions as version (version)}<option value={version}></option>{/each}</datalist
	>
	<div class="pair">
		<label>From<input list={uid} placeholder="Any earlier" bind:value={minimum} /></label>
		<label>Through<input list={uid} placeholder="Any later" bind:value={maximum} /></label>
		<label class="bound"
			><input type="checkbox" bind:checked={excludeMin} disabled={!minimum} />Exclude start</label
		>
		<label class="bound"
			><input type="checkbox" bind:checked={excludeMax} disabled={!maximum} />Exclude end</label
		>
		<label
			>Operating system<select bind:value={os}
				><option value="">Any OS</option><option value="windows">Windows</option><option
					value="linux">Linux</option
				><option value="macos">macOS</option></select
			></label
		>
		<label>Compiler build<input bind:value={compiler} placeholder="Any, e.g. gcc.11.2" /></label>
	</div>
	{#if versions.length}
		<div class="choices">
			{#each versions as version (version)}
				<button
					type="button"
					aria-label={'Only ' + version}
					aria-pressed={minimum === version && maximum === version && !excludeMin && !excludeMax}
					onclick={() => {
						minimum = maximum = version;
						excludeMin = excludeMax = false;
					}}>{version}</button
				>
			{/each}
		</div>
	{/if}
	{#if result.error}<p class="warning">{result.error}</p>{:else}
		<code>{result.expression || 'Enter a range, choose an exact version, or set an OS.'}</code>{/if}
	<div class="choices">
		<button
			type="button"
			disabled={!result.expression}
			onclick={() => {
				if (result.expression) onapply(result.expression);
			}}>{action}</button
		>
		<button
			type="button"
			disabled={!minimum && !maximum && !os && !compiler}
			onclick={() => {
				minimum = maximum = os = compiler = '';
				excludeMin = excludeMax = false;
			}}>Clear fields</button
		>
	</div>
</fieldset>

<style>
	.builder {
		display: grid;
		gap: 0.65rem;
		min-width: 0;
		padding: 0.7rem;
		border: 1px solid var(--line);
		border-radius: 0.55rem;
		background: var(--page);
		font-size: 0.8rem;
		color: var(--text-muted);
	}
	legend {
		font-weight: 650;
		color: var(--text);
		padding: 0 0.3rem;
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.55rem;
	}
	label {
		display: grid;
		gap: 0.3rem;
		align-content: start;
	}
	.bound,
	.choices {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
	}
	input,
	select,
	button {
		color: var(--text);
		min-width: 0;
		max-width: 100%;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--surface);
		padding: 0.4rem 0.5rem;
		accent-color: var(--accent-orange);
	}
	code {
		overflow-wrap: anywhere;
	}
	.warning {
		color: var(--hpm-warning-text);
	}
	button {
		cursor: pointer;
		transition:
			background 140ms,
			border-color 140ms;
	}
	button:hover:not(:disabled) {
		background: var(--hpm-hover-bg-strong);
		border-color: var(--accent-orange);
	}
	button[aria-pressed='true'] {
		background: var(--accent-orange);
		color: var(--page);
		border-color: var(--accent-orange);
	}
	button[aria-pressed='true']:hover:not(:disabled) {
		background: color-mix(in srgb, var(--accent-orange), white 15%);
	}
	button:active:not(:disabled) {
		filter: brightness(0.82);
	}
	button:disabled {
		cursor: default;
		opacity: 0.5;
	}
	:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
</style>
