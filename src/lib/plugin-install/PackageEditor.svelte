<script lang="ts">
	import { diagnose, legacyMetadataIssue } from './draft-health';
	import { onMount, type Snippet } from 'svelte';
	import { Activity, LoaderCircle, CircleCheck, CircleAlert, WandSparkles } from '@lucide/svelte';
	import type { Choice } from './SearchPicker.svelte';

	import ConfigPreviewPanel from '../live-json-editor/ConfigPreviewPanel.svelte';
	import PackageConfigControls from '../live-json-editor/PackageConfigControls.svelte';

	import { runHoudiniPluginAction } from '../houdini/client';
	import { evaluatePackage } from '../houdini/package-evaluation';
	import { updatePackageConfigText } from '../live-json-editor/config-editor';
	import { inspectPackageConfig, fixBasicJsonSyntax } from '../houdini/package-ingester';
	import { changeKey } from '../houdini/config-text';
	import { fullVersion, activationRule, evaluateEnable } from '../houdini/activation';
	import type { HoudiniInstall } from '../houdini/types';
	let {
		visible,
		draftId,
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
		visible: boolean;
		draftId: string;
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
			id: string,
			panel: Snippet,
			health: Snippet,
			read: () => { messages: string[]; checking: boolean; installId?: string }
		) => () => void;
		onchange: (s: string) => void;
	} = $props();
	const id = $props.id();
	onMount(() =>
		registerIssues(draftId, issues, health, () => ({
			messages,
			installId: installation?.id,
			checking: !!pathKey && !checked
		}))
	);
	let versions = $derived([...new Set(installs.flatMap((i) => [i.version, fullVersion(i)]))]);
	let installation = $derived(installs[0]);
	let build = $derived(installation ? fullVersion(installation) : '');
	let os = $derived(installation?.platform?.toLowerCase() || 'windows');
	let inspection = $derived(inspectPackageConfig(text));
	let variables = $derived({
		...installation?.variables,
		HOUDINI_PACKAGE_PATH:
			source?.replaceAll('\\', '/').split('/').slice(0, -1).join('/') ||
			installation?.packageDirectory?.replaceAll('\\', '/') ||
			'$HOUDINI_PACKAGE_PATH',
		houdini_version: build,
		houdini_os: os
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
		return installation && paths.length && os === installation.platform?.toLowerCase() && !checkout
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
	let initial = $derived.by(() => {
		const before = originalInspection;
		return diagnose(
			original,
			before,
			originalResult,
			evaluateEnable(before.config?.enable, variables),
			variables,
			installation?.packageFiles ?? packageNames
		);
	});
	let messages = $derived([
		...diagnose(
			text,
			inspection,
			result,
			enabled,
			variables,
			installation?.packageFiles ?? packageNames
		),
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
	let reviewed = $state<string[]>([]);
	let report = $derived([...new Set([...reviewed, ...existing, ...messages])]);
	function repair(next: string) {
		reviewed = report;
		onchange(next);
	}
	function migratePath() {
		const config = inspection.config;
		if (config && 'path' in config && !('hpath' in config))
			repair(changeKey(changeKey(text, ['path'], undefined), ['hpath'], config.path));
	}
	let syntax = $derived(inspection.fatal ? fixBasicJsonSyntax(text) : undefined);
	function update(value: Record<string, unknown>) {
		if (inspection.config) onchange(updatePackageConfigText(text, inspection.config, value));
	}
</script>

{#snippet health()}
	{@const checking = !!pathKey && !checked}
	<div
		class={['health', { checking, attention: !!messages.length }]}
		role="status"
		aria-label="Config health"
	>
		{#if checking}<LoaderCircle class="health-spinner" size={15} />{:else}<Activity
				size={15}
			/>{/if}<strong>{inspection.fatal ? 'Invalid JSON' : 'JSON valid'}</strong>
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
{/snippet}
{#snippet issues()}
	<section id={id + '-report'} tabindex="-1" aria-label="Config issues" class="issues">
		<strong aria-live="polite">Config issues · {messages.length}</strong>

		{#if !report.length}<p class="clean">No issues detected</p>{/if}
		{#each report as msg (msg)}
			{@const pending =
				!!(!inspection.config && !messages.includes(msg)) ||
				(msg.startsWith('Missing folder · ') && !!pathKey && (!checked || !!checked.error))}
			{@const fixed = !pending && !messages.includes(msg)}
			<div class="issue-row">
				<p class={{ repaired: fixed, pending }}>
					{#if fixed}<CircleCheck aria-label="Fixed" size={16} />{:else}<CircleAlert
							aria-label={pending ? 'Unchecked' : 'Open'}
							size={16}
						/>{/if}<span>{msg}</span>
				</p>
				{#if !pending && !fixed}{@const issue = inspection.issues.find((i) => i.message === msg)}
					{#if issue?.code === 'deprecated-path' && inspection.config && 'path' in inspection.config && !('hpath' in inspection.config)}
						<button
							aria-label="Replace path with hpath"
							title="Replace path with hpath"
							type="button"
							disabled={locked}
							onclick={migratePath}><WandSparkles size={16} /></button
						>
					{/if}
					{#if msg === legacyMetadataIssue && inspection.config && 'hpm' in inspection.config}
						<button
							aria-label="Remove HPM metadata"
							title="Remove HPM metadata"
							type="button"
							disabled={locked}
							onclick={() => repair(changeKey(text, ['hpm'], undefined))}
							><WandSparkles size={16} /></button
						>
					{/if}
					{#if issue?.code === 'invalid-json' && syntax?.fixed}<button
							aria-label="Repair JSON syntax"
							title="Repair JSON syntax"
							type="button"
							disabled={locked}
							onclick={() => syntax && repair(syntax.text)}><WandSparkles size={16} /></button
						>{/if}
				{/if}
			</div>{/each}
	</section>
{/snippet}
{#if visible}<div class="editor">
		<div class="controls">
			{#if inspection.config}
				<PackageConfigControls
					standalone
					{loadPaths}
					{versions}
					{packageNames}
					config={inspection.config}
					initialConfig={originalInspection.config ?? {}}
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
{/if}

<style>
	.health {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		flex-wrap: wrap;
		font-size: 0.78rem;
		color: var(--text-muted);
		padding: 0.35rem 0;
		justify-content: flex-end;
	}
	.health.attention {
		color: var(--accent-orange);
	}
	.health.checking {
		color: #facc15;
	}
	.health :global(.health-spinner) {
		animation: checking-spin 0.9s linear infinite;
	}
	@keyframes checking-spin {
		to {
			transform: rotate(360deg);
		}
	}
	.issues {
		display: grid;
		grid-auto-rows: max-content;
		grid-template-columns: minmax(0, 1fr);
		min-width: 0;
		flex: 1 1 auto;
		min-height: min(10rem, 25dvh);
		max-height: 48dvh;
		overflow: auto;
		align-content: start;
		gap: 0;
		font-size: 0.82rem;
		border-top: 1px solid var(--line);
		padding: 0.85rem 0.25rem;
		margin-top: 0.6rem;
		overflow-wrap: anywhere;
	}
	.issue-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 2rem;
		align-items: center;
		min-height: 2.75rem;
		column-gap: 0.45rem;
		border-bottom: 1px solid var(--line);
		padding: 0.45rem 0;
	}
	.issue-row button {
		display: grid;
		place-items: center;
		width: 2rem;
		height: 2rem;
		padding: 0;
		border-radius: 6px;
		border: 1px solid var(--line-strong);
		background: var(--surface-raised);
		cursor: pointer;
		color: var(--text);
	}
	.issue-row button:hover:not(:disabled) {
		color: var(--accent-orange);
		border-color: currentColor;
	}
	.issue-row button:active:not(:disabled) {
		filter: brightness(0.8);
	}
	.issue-row button :global(svg) {
		margin: 0;
	}
	.issues p.repaired span {
		text-decoration: line-through;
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
	.issues p.repaired {
		color: var(--hpm-success-text, #51c7a1);
	}
	.issues p.clean,
	.issues p.pending {
		color: var(--text-muted);
	}
	@media (max-width: 740px) {
		.issues {
			max-height: 40dvh;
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
