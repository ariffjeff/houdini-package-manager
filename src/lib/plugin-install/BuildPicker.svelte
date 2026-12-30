<script lang="ts">
	import { fullVersion } from '../houdini/activation';
	import type { HoudiniInstall } from '../houdini/types';
	let {
		installs,
		selection,
		onchange
	}: { installs: HoudiniInstall[]; selection: string[]; onchange: (values: string[]) => void } =
		$props();
	let majors = $derived([...new Set(installs.map((i) => i.version.split('.')[0]))]);
	function choose(scope: string) {
		const next = selection.filter(
			(v) => v !== scope && !v.startsWith(scope + '.') && !scope.startsWith(v + '.')
		);
		if (!selection.includes(scope)) next.push(scope);
		onchange(next);
	}
</script>

{#snippet option(value: string, label: string)}
	<button type="button" aria-pressed={selection.includes(value)} onclick={() => choose(value)}
		>{label}</button
	>
{/snippet}
<fieldset>
	<legend>Houdini targets</legend>
	<p>Choose an entire series to include future builds, or select specific builds.</p>
	{#each majors as major (major)}
		<div class="series">
			{@render option(major, major + '.x')}
			<div>
				{#each [...new Set(installs
							.filter((i) => i.version.split('.')[0] === major)
							.map((i) => i.version))] as version (version)}
					<div class="builds">
						{@render option(version, version)}
						{#each installs.filter((i) => i.version === version) as installation (installation.id)}
							{@render option(fullVersion(installation), fullVersion(installation))}
						{/each}
					</div>
				{/each}
			</div>
		</div>
	{/each}
	{#if !installs.length}<p>No builds found. Run a Library scan first.</p>{/if}
</fieldset>

<style>
	fieldset {
		min-width: 0;
	}
	legend {
		font-weight: 700;
	}
	p {
		margin: 0.25rem 0 0.6rem;
		color: var(--text-muted);
		font-size: 0.8rem;
	}
	.series,
	.builds {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: start;
	}
	.series {
		border-top: 1px solid var(--line);
		padding: 0.55rem 0;
	}
	.series > div {
		flex: 1;
	}
	.builds + .builds {
		margin-top: 0.4rem;
	}
	button {
		cursor: pointer;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		padding: 0.33rem 0.58rem;
		font-weight: 600;
		font-size: 0.8rem;
		transition:
			background 0.15s,
			border-color 0.15s;
	}
	button:hover:not(:disabled) {
		border-color: var(--accent-orange);
		background: var(--hpm-hover-bg);
	}
	button[aria-pressed='true'],
	button[aria-pressed='true']:hover:not(:disabled) {
		background: var(--accent-orange);
		border-color: var(--accent-orange);
		color: var(--page);
	}
	button[aria-pressed='true']:hover:not(:disabled) {
		background: color-mix(in srgb, var(--accent-orange), white 14%);
	}
	button:active:not(:disabled) {
		filter: brightness(0.85);
	}
	button:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
</style>
