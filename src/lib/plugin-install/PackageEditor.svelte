<script lang="ts">
	import ConfigPreviewPanel from '../live-json-editor/ConfigPreviewPanel.svelte';
	import PackageConfigControls from '../live-json-editor/PackageConfigControls.svelte';
	import PackageRules from './PackageRules.svelte';
	import { runHoudiniPluginAction } from '../houdini/client';
	import { evaluatePackage, packageDependencies } from '../houdini/package-evaluation';
	import {
		findConfigErrorRanges,
		updatePackageConfigText
	} from '../live-json-editor/config-editor';
	import { inspectPackageConfig, fixBasicJsonSyntax } from '../houdini/package-ingester';
	import { changeKey } from '../houdini/config-text';
	import { fullVersion, evaluateEnable } from '../houdini/activation';
	import type { HoudiniInstall } from '../houdini/types';
	let {
		text,
		original,
		installs,
		source,
		checkout,
		packageNames = [],
		onchange
	}: {
		text: string;
		original: string;
		installs: HoudiniInstall[];
		source?: string;
		checkout?: string;
		packageNames?: string[];
		onchange: (s: string) => void;
	} = $props();
	const id = $props.id();
	let previewVersion = $state(''),
		platform = $state(''),
		compiler = $state('');
	let versions = $derived([...new Set(installs.flatMap((i) => [i.version, fullVersion(i)]))]);
	let build = $derived(previewVersion || (installs[0] ? fullVersion(installs[0]) : ''));
	let installation = $derived(installs.find((i) => fullVersion(i) === build));
	let base = $derived(installation ?? installs[0]);
	let os = $derived(platform || base?.platform?.toLowerCase() || 'windows');
	let inspection = $derived(inspectPackageConfig(text));
	let variables = $derived({
		...base?.variables,
		HOUDINI_PACKAGE_PATH:
			source?.replaceAll('\\', '/').split('/').slice(0, -1).join('/') ||
			base?.packageDirectory?.replaceAll('\\', '/') ||
			'$HOUDINI_PACKAGE_PATH',
		houdini_version: build,
		houdini_os: os,
		...(compiler ? { houdini_platform_build: compiler } : {})
	});
	let result = $derived(evaluatePackage(inspection.config ?? {}, variables));
	let enabled = $derived(evaluateEnable(inspection.config?.enable, variables));
	let issueKinds = $derived(
		inspection.issues.map((i) =>
			i.code === 'path-alias-conflict'
				? 'duplicate-path-aliases'
				: i.code === 'path-alias-location'
					? 'invalid-path-alias-location'
					: i.code
		)
	);
	let pathResult = $state<{ key: string; missing: string[]; raw: string[]; error?: string }>();
	let pathKey = $derived(
		installation &&
			inspection.config &&
			result.paths.length &&
			os === installation.platform?.toLowerCase() &&
			!compiler &&
			!checkout
			? JSON.stringify([installation.id, text])
			: ''
	);
	function validate() {
		const key = pathKey;
		if (!key || !installation) return;
		const installId = installation.id,
			configText = text;
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			try {
				const checked = await runHoudiniPluginAction(
					{ action: 'validate-config-paths', installId, configText },
					controller.signal
				);
				if (!controller.signal.aborted)
					pathResult = {
						key,
						missing: checked.missingPaths ?? [],
						raw: checked.missingPathValues ?? []
					};
			} catch {
				if (!controller.signal.aborted)
					pathResult = {
						key,
						missing: [],
						raw: [],
						error: 'Path check unavailable. Verify the folders before applying.'
					};
			}
		}, 450);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}
	$effect(validate);
	let checked = $derived(pathResult?.key === pathKey ? pathResult : undefined);
	let messages = $derived.by(() => {
		const list = inspection.issues.map((i) => i.message);
		if (!inspection.config) return list;
		const refs = findConfigErrorRanges(text, result.variables).filter((r) => r.kind === 'variable');
		for (const ref of refs) list.push(ref.description);
		if (enabled !== false) {
			const known = new Set(
				(installation?.packageFiles ?? packageNames).map((file) =>
					file.replace(/\.json$/i, '').toLowerCase()
				)
			);
			for (const key of ['requires', 'recommends'] as const)
				for (const dependency of packageDependencies(inspection.config[key], variables)) {
					if (dependency.conditional)
						list.push('Unresolved ' + key + ' condition for ' + dependency.name + '.');
					else if (!known.has(dependency.name.toLowerCase()))
						list.push(
							(key === 'requires' ? 'Required' : 'Recommended') +
								' package ' +
								dependency.name +
								' was not found in the scan.'
						);
				}
		}
		if (checked?.error) list.push(checked.error);
		for (const p of checked?.missing ?? []) list.push('Missing folder · ' + p);
		if (result.unknowns.length || enabled === undefined)
			list.push(
				'Some conditions could not be evaluated. Check the compiler build and environment.'
			);
		if (build && !/^\d+(\.\d+){1,2}$/.test(build))
			list.push('Use a Houdini series or full build number.');
		return [...new Set(list)];
	});
	function migratePath() {
		const config = inspection.config;
		if (config && 'path' in config && !('hpath' in config))
			onchange(changeKey(changeKey(text, ['path'], undefined), ['hpath'], config.path));
	}
	let syntax = $derived(inspection.fatal ? fixBasicJsonSyntax(text) : undefined);
	function update(value: Record<string, unknown>) {
		if (inspection.config) onchange(updatePackageConfigText(text, inspection.config, value));
	}
</script>

<section id={id + '-report'} tabindex="-1" aria-label="Config preview and issues" class="report">
	<div class="preview-options">
		<strong>Preview only</strong>
		<label
			>Houdini version<input
				list={id}
				placeholder={build || '21.0.559'}
				bind:value={previewVersion}
			/></label
		>
		<datalist {id}
			>{#each versions as v (v)}<option value={v}></option>{/each}</datalist
		>
		<label
			>Preview OS<select bind:value={platform}
				><option value="">Current ({base?.platform ?? 'Windows'})</option><option value="windows"
					>Windows</option
				><option value="linux">Linux</option><option value="macos">macOS</option></select
			></label
		>
		<label>Preview compiler<input placeholder="e.g. gcc.11.2" bind:value={compiler} /></label>
		<button
			type="button"
			disabled={!previewVersion && !platform && !compiler}
			onclick={() => {
				previewVersion = platform = compiler = '';
			}}>Reset preview</button
		>
	</div>
	{#if inspection.config}
		<details>
			<summary
				>{build} · {os} · {enabled === undefined ? 'Conditional' : enabled ? 'Enabled' : 'Disabled'} ·
				{result.paths.length} resolved {result.paths.length === 1 ? 'path' : 'paths'}</summary
			>
			{#each result.paths as path, i (i)}<code>{path}</code>{:else}<small
					>No load paths resolved.</small
				>{/each}
		</details>
	{/if}
	<div class={['issues', { warning: messages.length }]}>
		<strong>Config issues · {messages.length}</strong>
		{#if pathKey && !checked}<small>Checking folders…</small>{/if}
		{#each messages as msg (msg)}<p>{msg}</p>{/each}
		{#if inspection.config && 'path' in inspection.config && !('hpath' in inspection.config)}
			<button type="button" onclick={migratePath}>Replace path with hpath</button>
		{/if}
	</div>
</section>
<div class="editor">
	<div class="controls">
		{#if inspection.config}
			{#if 'hpm' in inspection.config}
				<p>This file contains legacy HPM metadata. New configs omit it.</p>
				<button type="button" onclick={() => onchange(changeKey(text, ['hpm'], undefined))}
					>Remove HPM metadata</button
				>
			{/if}
			<PackageRules config={inspection.config} {text} {versions} {onchange} />
			<PackageConfigControls
				standalone
				{versions}
				{packageNames}
				config={inspection.config}
				onChange={update}
			/>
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
			{#if messages.length}
				<button
					class="issues-link"
					type="button"
					onclick={() => {
						const report = document.getElementById(id + '-report');
						report?.focus({ preventScroll: true });
						report?.scrollIntoView({ block: 'nearest' });
					}}>View {messages.length} {messages.length === 1 ? 'issue' : 'issues'} ↑</button
				>
			{/if}
		</div>
		<ConfigPreviewPanel
			originalText={original}
			previewText={text}
			editable
			onEdit={onchange}
			evaluatedVariables={variables}
			{issueKinds}
			missingPaths={checked?.missing}
			missingPathValues={checked?.raw}
			onReset={() => onchange(original)}
			fillHeight
		/>
	</div>
</div>

<style>
	.report {
		display: grid;
		min-width: 0;
		gap: 0.65rem;
		padding: 0.9rem 1rem;
		background: var(--surface);
		border-radius: 10px;
		border: 1px solid var(--line);
		font-size: 0.84rem;
	}
	.preview-options {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	.preview-options label {
		display: grid;
		gap: 0.2rem;
		color: var(--text-muted);
		font-size: 0.75rem;
		flex: 1 1 8rem;
		min-width: 0;
	}
	.preview-options input {
		min-width: 0;
		padding: 0.35rem 0.5rem;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		background: var(--page);
		color: var(--text);
	}
	.preview-options button {
		margin: 1rem 0 0;
	}
	summary {
		cursor: pointer;
	}
	.report code {
		display: block;
		overflow-wrap: anywhere;
		padding: 0.25rem 0;
		color: var(--text-muted);
	}
	.issues {
		padding-top: 0.6rem;
		border-top: 1px solid var(--line);
		overflow-wrap: anywhere;
	}
	.issues small {
		margin-left: 0.6rem;
	}
	.issues.warning {
		color: var(--hpm-warning-text);
	}
	.issues p {
		margin: 0.3rem 0;
	}
	.controls {
		display: grid;
		gap: 0.7rem;
	}
	button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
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
	.issues-link {
		margin: 0;
		color: var(--hpm-warning-text);
		font-size: 0.82rem;
	}
	.title {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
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
