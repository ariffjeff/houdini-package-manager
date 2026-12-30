<script lang="ts">
	import ConfigPreviewPanel from '../live-json-editor/ConfigPreviewPanel.svelte';
	import PackageConfigControls from '../live-json-editor/PackageConfigControls.svelte';
	import { updatePackageConfigText } from '../live-json-editor/config-editor';
	import { inspectPackageConfig, fixBasicJsonSyntax } from '../houdini/package-ingester';
	import { changeKey } from '../houdini/config-text';
	import { fullVersion } from '../houdini/activation';
	import type { HoudiniInstall } from '../houdini/types';
	let {
		text,
		original,
		installs,
		onchange
	}: { text: string; original: string; installs: HoudiniInstall[]; onchange: (s: string) => void } =
		$props();
	let build = $state('');
	let inspection = $derived(inspectPackageConfig(text));
	let variables = $derived((installs.find((i) => i.id === build) ?? installs[0])?.variables ?? {});
	let syntax = $derived(inspection.fatal ? fixBasicJsonSyntax(text) : undefined);
	function update(value: Record<string, unknown>) {
		if (inspection.config) onchange(updatePackageConfigText(text, inspection.config, value));
	}
</script>

<div class="editor">
	<div class="controls">
		{#if inspection.config}
			{#if 'hpm' in inspection.config}
				<p>Legacy HPM metadata can cause Houdini diagnostics.</p>
				<button type="button" onclick={() => onchange(changeKey(text, ['hpm'], undefined))}
					>Remove HPM metadata</button
				>
			{/if}
			<PackageConfigControls standalone config={inspection.config} onChange={update} />
		{:else}
			<p role="alert">{inspection.issues[0]?.message}</p>
			{#if syntax?.fixed}<button type="button" onclick={() => syntax && onchange(syntax.text)}
					>Repair JSON syntax</button
				>{/if}
		{/if}
	</div>
	<div class="code">
		<div class="title">
			<strong>Package JSON</strong>
			<label
				>Evaluate for
				<select bind:value={build}>
					{#each installs as install (install.id)}<option value={install.id}
							>{fullVersion(install)}</option
						>{/each}
				</select></label
			>
		</div>
		<ConfigPreviewPanel
			originalText={original}
			previewText={text}
			editable
			onEdit={onchange}
			evaluatedVariables={variables}
			onReset={() => onchange(original)}
			fillHeight
		/>
	</div>
</div>

<style>
	.editor {
		display: grid;
		grid-template-columns: minmax(290px, 1fr) minmax(350px, 1.3fr);
		gap: 1rem;
		align-items: start;
	}
	.code,
	.controls {
		min-width: 0;
	}
	.code {
		position: sticky;
		top: 1rem;
		display: flex;
		flex-direction: column;
		height: clamp(450px, 70vh, 850px);
		gap: 0.6rem;
	}
	.title {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}
	.title label {
		font-size: 0.8rem;
		color: var(--text-muted);
	}
	select,
	button {
		color: var(--text);
		border: 1px solid var(--line-strong);
		background: var(--page);
		padding: 0.35rem 0.5rem;
		border-radius: 6px;
		cursor: pointer;
	}
	p {
		color: var(--hpm-warning-text);
		margin: 0.6rem 0;
	}
	button {
		margin-bottom: 0.75rem;
	}
	button:hover:not(:disabled) {
		border-color: var(--accent-orange);
	}
	button:active:not(:disabled) {
		background: var(--hpm-hover-bg-strong);
	}
	@media (max-width: 1050px) {
		.editor {
			grid-template-columns: 1fr;
		}
		.code {
			position: static;
			grid-row: 1;
		}
	}
</style>
