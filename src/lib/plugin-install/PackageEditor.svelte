<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { Activity, CircleCheck, CircleAlert } from '@lucide/svelte';
	import type { Choice } from './SearchPicker.svelte';
	import PlatformPicker from '../houdini/PlatformPicker.svelte';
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
	import { fullVersion, activationRule, evaluateEnable } from '../houdini/activation';
	import type { HoudiniInstall } from '../houdini/types';
	let {
		text,
		original,
		installs,
		source,
		checkout,
		packageNames = [],
		loadPaths,
		registerIssues,
		activation,
		scopes,
		locked = false,
		onchange
	}: {
		text: string;
		original: string;
		installs: HoudiniInstall[];
		source?: string;
		checkout?: string;
		packageNames?: string[];
		loadPaths: Choice[];
		locked?: boolean;
		activation?: 'enable' | 'disable';
		scopes: string[];
		registerIssues: (
			panel: Snippet,
			read: () => { messages: string[]; checking: boolean }
		) => () => void;
		onchange: (s: string) => void;
	} = $props();
	const id = $props.id();
	onMount(() => registerIssues(issues, () => ({ messages, checking: !!pathKey && !checked })));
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
	let projected = $derived.by(() => {
		if (!activation || !inspection.config) return;
		if (!scopes.length) return { error: 'Choose at least one build for the activation rule.' };
		try {
			const base = inspection.config.enable;
			const rule = activationRule(base, activation, scopes);
			return { rule, text: rule === base ? text : changeKey(text, ['enable'], rule) };
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	let enabled = $derived(
		evaluateEnable(projected?.text ? projected.rule : inspection.config?.enable, variables)
	);
	let showBase = $state(false);
	let showingActivation = $derived(!!projected?.text && !showBase);

	let issueKinds = $derived(
		inspection.issues.map((i) =>
			i.code === 'path-alias-conflict'
				? 'duplicate-path-aliases'
				: i.code === 'path-alias-location'
					? 'invalid-path-alias-location'
					: i.code
		)
	);
	type FolderCheck = { key: string; missing: string[]; raw: string[]; error?: string };
	let pathResult = $state<FolderCheck>(),
		initialFolders = $state<FolderCheck>();
	let originalInspection = $derived(inspectPackageConfig(original));
	let originalResult = $derived(evaluatePackage(originalInspection.config ?? {}, variables));
	function checkKey(configText: string, paths: string[]) {
		return installation &&
			paths.length &&
			os === installation.platform?.toLowerCase() &&
			!compiler &&
			!checkout
			? JSON.stringify([installation.id, configText])
			: '';
	}
	let pathKey = $derived(checkKey(text, result.paths));
	let folderKey = $derived(checkKey(original, originalResult.paths));
	function validate(key: string, configText: string, save: (value: FolderCheck) => void) {
		if (!key || !installation) return;
		const installId = installation.id;
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			try {
				const checked = await runHoudiniPluginAction(
					{ action: 'validate-config-paths', installId, configText },
					controller.signal
				);
				if (!controller.signal.aborted)
					save({
						key,
						missing: checked.missingPaths ?? [],
						raw: checked.missingPathValues ?? []
					});
			} catch {
				if (!controller.signal.aborted)
					save({
						key,
						missing: [],
						raw: [],
						error: 'Path check unavailable. Verify the folders before applying.'
					});
			}
		}, 450);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}
	function watchOriginal() {
		return validate(folderKey, original, (value) => {
			initialFolders = value;
		});
	}
	function watchDraft() {
		if (pathKey !== folderKey)
			return validate(pathKey, text, (value) => {
				pathResult = value;
			});
	}
	$effect(watchOriginal);
	$effect(watchDraft);
	let checked = $derived(
		pathKey === folderKey
			? initialFolders?.key === folderKey
				? initialFolders
				: undefined
			: pathResult?.key === pathKey
				? pathResult
				: undefined
	);
	function diagnose(
		text: string,
		inspection: ReturnType<typeof inspectPackageConfig>,
		result: ReturnType<typeof evaluatePackage>,
		enabled: boolean | undefined
	) {
		const list = inspection.issues.map((i) => i.message);
		if (!inspection.config) return list;
		if ('hpm' in inspection.config)
			list.push('This file contains legacy HPM metadata. New configs omit it.');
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
		if (result.unknowns.length || enabled === undefined)
			list.push(
				'Some conditions could not be evaluated. Check the compiler build and environment.'
			);
		if (build && !/^\d+(\.\d+){1,2}$/.test(build))
			list.push('Use a Houdini series or full build number.');
		return [...new Set(list)];
	}
	let initial = $derived.by(() => {
		const before = originalInspection;
		return diagnose(
			original,
			before,
			originalResult,
			evaluateEnable(before.config?.enable, variables)
		);
	});
	let messages = $derived([
		...diagnose(text, inspection, result, enabled),
		...(projected?.error ? [projected.error] : []),
		...(checked?.error ? [checked.error] : []),
		...(checked?.missing ?? []).map((p) => 'Missing folder · ' + p)
	]);
	let existing = $derived([
		...initial,
		...(initialFolders?.key === folderKey ? initialFolders.missing : []).map(
			(p) => 'Missing folder · ' + p
		)
	]);
	let report = $derived([...new Set([...existing, ...messages])]);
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

<div class="health" role="status" aria-label="Config health">
	<Activity size={15} /><strong>{inspection.fatal ? 'Invalid JSON' : 'JSON valid'}</strong>
	<span
		>{!inspection.config
			? 'Folder check paused'
			: !result.paths.length
				? 'No load paths'
				: checkout
					? 'Checkout paths checked on Apply'
					: !pathKey
						? 'Folder checks require a local build'
						: !checked
							? 'Checking load folders for ' + build + '…'
							: checked.error
								? 'Folder check unavailable'
								: checked.missing.length
									? checked.missing.length + ' missing folders'
									: result.paths.length + ' load paths checked'}</span
	>
	<span
		>{messages.length
			? messages.length + ' open ' + (messages.length === 1 ? 'issue' : 'issues')
			: 'No open issues'}</span
	>
</div>
<section aria-label="Config preview" class="report">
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
		<div class="os">
			<PlatformPicker current={base?.platform ?? 'Windows'} bind:value={platform} />
		</div>
		<label>Preview compiler<input placeholder="e.g. gcc.11.2" bind:value={compiler} /></label>
		<button
			type="button"
			disabled={!previewVersion && !platform && !compiler}
			onclick={() => {
				previewVersion = platform = compiler = '';
			}}>Reset preview</button
		>
	</div>
	<details>
		<summary
			>{build} · {os} · {!inspection.config
				? 'Unavailable'
				: enabled === undefined
					? 'Conditional'
					: enabled
						? 'Enabled'
						: 'Disabled'} ·
			{result.paths.length} resolved {result.paths.length === 1 ? 'path' : 'paths'}</summary
		>
		{#each result.paths as path, i (i)}<code>{path}</code>{:else}<small
				>No load paths resolved.</small
			>{/each}
	</details>
</section>
{#snippet issues()}
	<section id={id + '-report'} tabindex="-1" aria-label="Config issues" class="issues">
		<strong aria-live="polite">Config issues · {messages.length}</strong>

		{#if !report.length}<p class="clean">No issues detected</p>{/if}
		{#each report as msg (msg)}
			{@const pending =
				!!(!inspection.config && !messages.includes(msg)) ||
				(msg.startsWith('Missing folder · ') && !!pathKey && (!checked || !!checked.error))}
			{@const fixed = !pending && !messages.includes(msg)}
			<p class={{ fixed, pending }}>
				{#if fixed}<CircleCheck aria-label="Fixed" size={16} />{:else}<CircleAlert
						aria-label={pending ? 'Unchecked' : 'Open'}
						size={16}
					/>{/if}<span>{msg}</span>
			</p>
		{/each}
		{#if inspection.config && 'path' in inspection.config && !('hpath' in inspection.config)}
			<button type="button" disabled={locked} onclick={migratePath}>Replace path with hpath</button>
		{/if}
		{#if inspection.config && 'hpm' in inspection.config}
			<button
				type="button"
				disabled={locked}
				onclick={() => onchange(changeKey(text, ['hpm'], undefined))}>Remove HPM metadata</button
			>
		{/if}
		{#if syntax?.fixed}<button
				type="button"
				disabled={locked}
				onclick={() => syntax && onchange(syntax.text)}>Repair JSON syntax</button
			>{/if}
	</section>
{/snippet}
<div class="editor">
	<div class="controls">
		{#if inspection.config}
			<PackageRules {loadPaths} config={inspection.config} {text} {versions} {onchange} />
			<PackageConfigControls
				standalone
				{loadPaths}
				{versions}
				{packageNames}
				config={inspection.config}
				onChange={update}
			/>
		{/if}
	</div>
	<div class="code">
		<div class="title">
			<strong>{showingActivation ? 'Package JSON · Activation preview' : 'Package JSON'}</strong>
			{#if projected?.text}<button
					type="button"
					class="issues-link"
					onclick={() => (showBase = !showBase)}
					>{showingActivation ? 'Edit base JSON' : 'View applied JSON'}</button
				>{/if}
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
			locked={locked || showingActivation}
			originalText={original}
			previewText={showingActivation ? projected!.text! : text}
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
	.health {
		display: flex;
		align-items: center;
		gap: 0.8rem;
		font-size: 0.79rem;
		padding: 0.45rem 0.8rem;
		border: 1px solid var(--line);
		border-radius: 7px;
		overflow: auto;
		white-space: nowrap;
		color: var(--text-muted);
	}
	.health strong {
		color: var(--text);
	}
	.health span:last-child {
		margin-left: auto;
	}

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
	.os {
		flex: 1 1 250px;
		min-width: 235px;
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
		display: grid;
		gap: 0.55rem;
		font-size: 0.82rem;
		border-top: 1px solid var(--line);
		padding: 0.85rem 0.25rem;
		margin-top: 0.6rem;
		overflow-wrap: anywhere;
	}
	.issues p {
		display: flex;
		gap: 0.45rem;
		align-items: flex-start;
		margin: 0;
	}
	.issues :global(svg) {
		flex: none;
		margin-top: 0.15rem;
	}
	.issues p.fixed {
		color: var(--hpm-success-text, #51c7a1);
	}
	.issues p.clean,
	.issues p.pending,
	.issues button {
		color: var(--text-muted);
	}
	.issues button {
		font-size: 0.78rem;
	}
	@media (max-width: 740px) {
		.issues {
			max-height: 9rem;
			overflow: auto;
		}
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
