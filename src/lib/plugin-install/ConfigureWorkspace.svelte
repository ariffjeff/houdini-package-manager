<script lang="ts">
	import { openSettingsDialog, settingsDialogState } from '../settings/settings-dialog.svelte';
	import { slide } from 'svelte/transition';
	import { SvelteMap } from 'svelte/reactivity';
	import { onDestroy, onMount, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		Plus,
		FileJson,
		Copy,
		Undo2,
		FolderOpen,
		Settings,
		Trash2,
		ArrowRight,
		GitBranch,
		ExternalLink,
		CircleAlert,
		CircleCheck,
		LoaderCircle,
		Check
	} from '@lucide/svelte';
	import { getActivityHistoryRetention } from '../settings/activity-settings.svelte';
	import { recordActivityEvent } from '../activity/activity-history.svelte';
	import { setLibraryDiscoveryCache } from '../library-state.svelte';
	import { runHoudiniPluginAction } from '../houdini/client';
	import { fullVersion, matchesScope } from '../houdini/activation';
	import { changeKey, configObject, retarget } from '../houdini/config-text';
	import {
		workspace,
		type PackageDraft,
		type PackageReview,
		type WorkspaceInfo,
		type StoredVersion,
		type Revision
	} from '../houdini/workspace';
	import type { HoudiniDiscoveryResponse } from '../houdini/types';
	import {
		pluginDiscoveryState,
		persistInstallQueue
	} from '../plugin-discovery/discovery-state.svelte';
	import type { PluginDiscoveryCandidate } from '../plugin-discovery/types';
	import { sortAndMarkLatestVersionOptions } from '../activation-map/plugin-detail';
	import BuildPicker from './BuildPicker.svelte';
	import SearchPicker, { type Choice } from './SearchPicker.svelte';
	import FolderField from './FolderField.svelte';
	import { parseGithubRepositoryUrl } from '../plugin-discovery/repository-url';
	import { inspectPackageConfig } from '../houdini/package-ingester';
	import { draftIssues } from './draft-health';
	import PackageEditor from './PackageEditor.svelte';
	const draftKey = 'hpm.package-drafts.v2';
	let info = $state<WorkspaceInfo>(),
		current = $state<HoudiniDiscoveryResponse>();
	type Status = () => { messages: string[]; checking: boolean; installId?: string };
	let active = $state('');
	const diagnostics = new SvelteMap<string, { panel: Snippet; health: Snippet; read: Status }>();
	let readStatus = $derived(diagnostics.get(active)?.read);
	let issuePanel = $derived(diagnostics.get(active)?.panel);
	let healthPanel = $derived(diagnostics.get(active)?.health);
	function registerIssues(id: string, panel: Snippet, health: Snippet, read: Status) {
		diagnostics.set(id, { panel, health, read });
		return () => {
			diagnostics.delete(id);
		};
	}
	let drafts = $state<PackageDraft[]>([]),
		ready = $state(false);
	let storage = $state(false),
		busy = $state(''),
		error = $state(''),
		message = $state('');
	let preferences = $derived(settingsDialogState.storage ?? info?.settings);
	let root = $derived(preferences?.root ?? '');
	let repository = $state(''),
		ref = $state(''),
		destination = $state('');
	let quickScope = $state('');
	let queuedId = $state('');
	let repoOptions = $state<string[]>([]),
		showRepo = $state(false);
	let applying = $state<string[]>([]);
	let checking = $state(false);
	const loadingVersions = new SvelteMap<string, { choice: Choice; controller: AbortController }>();
	const versionErrors = new SvelteMap<string, string>();
	let switching = $derived(loadingVersions.get(active)?.choice);
	onDestroy(() => {
		for (const request of loadingVersions.values()) request.controller.abort();
		loadingVersions.clear();
	});
	function draftStatus(entry: PackageDraft) {
		if (loadingVersions.has(entry.id))
			return { busy: true, count: 0, label: loadingVersions.get(entry.id)?.choice.label };

		if (applying.includes(entry.id))
			return { busy: true, count: 0, label: checking ? 'Checking…' : 'Applying…' };
		const changed =
			!entry.source ||
			entry.text !== entry.original ||
			entry.activation ||
			entry.remove ||
			entry.removeVersion;
		const status = diagnostics.get(entry.id)?.read();
		const count =
			entry.remove || entry.downloadOnly
				? 0
				: (status?.messages.length ?? inspectPackageConfig(entry.text).issues.length);
		return {
			busy: status?.checking,
			count,
			label: [
				changed ? 'Unsaved' : '',

				count ? count + ' ' + (count === 1 ? 'issue' : 'issues') : ''
			]
				.filter(Boolean)
				.join(' · ')
		};
	}
	let writing = $derived(applying.length > 0);
	let locked = $derived(!storage && applying.includes(active));
	type Confirmation = {
		batch: PackageDraft[];
		digest?: string;
		warnings: string[];
		issues: string[];
	};
	function showIssues(node: HTMLDialogElement) {
		node.showModal();
		node.querySelector('button')?.focus();
	}
	let pending = $state<Confirmation>();
	let confirmation = $derived(
		pending &&
			pending.batch.some((d) => d.id === active) &&
			pending.batch.every(
				(saved) => JSON.stringify(drafts.find((d) => d.id === saved.id)) === JSON.stringify(saved)
			)
			? pending
			: undefined
	);
	function consequences(review: PackageReview, batch: PackageDraft[]) {
		const warnings = [...review.warnings, ...review.removals.map((folder) => 'Archive ' + folder)];
		for (const file of review.files) {
			if (file.after === null) warnings.push('Remove ' + file.path);
			else if (file.before !== null && !batch.some((d) => d.source === file.path))
				warnings.push('Also update ' + file.path);
		}
		return [...new Set(warnings)];
	}
	let draft = $derived(drafts.find((d) => d.id === active));
	let installs = $derived(current?.installs ?? []);
	let series = $derived(
		[...new Set(installs.map((i) => i.version))].sort((a, b) =>
			b.localeCompare(a, 'en', { numeric: true })
		)
	);
	let targets = $derived(current?.targets ?? []);
	let existing = $derived.by(() => {
		return [
			...new Map(
				targets.filter((t) => t.origin === 'user' && t.packagePath).map((t) => [t.packagePath, t])
			).values()
		];
	});
	let fileChoices = $derived(
		existing
			.map((t) => {
				const ids = new Set(
					targets
						.filter((target) => target.packagePath === t.packagePath)
						.map((target) => target.installId)
				);
				const builds = installs.filter((i) => ids.has(i.id));
				const install = builds[0];
				return {
					value: t.packagePath!,
					label: t.packageFile,
					group: install?.version ?? 'Other',
					detail: [builds.map(fullVersion).join(', '), t.resolvedVersion, t.packagePath]
						.filter(Boolean)
						.join(' · ')
				};
			})
			.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
	);
	let inventoryLoading = $state(false),
		inventoryReady = $state(false),
		generation = 0;
	let repoHash = $state('');

	let locations = $derived([
		...new Set([
			...(preferences?.locations ?? []),
			...(current?.plugins.flatMap(
				(p) => p.sources?.filter((s) => s.exists).map((s) => s.path) ?? []
			) ?? [])
		])
	]);
	let loadPaths = $derived.by(() => {
		const choices = new SvelteMap<string, Choice>();
		const normalize = (path: string) => path.replaceAll('\\', '/').replace(/([^:])\/$/, '$1');
		const globalFolder = preferences?.root;
		const managed = (folder: string) =>
			globalFolder && normalize(folder).startsWith(normalize(globalFolder) + '/');
		function add(folder: string | undefined, label: string, group: string) {
			if (!folder) return;
			const value = normalize(folder);
			if (!value || choices.has(value)) return;
			choices.set(value, { value, detail: value, label, group });
		}
		const directory = draft?.revision?.directory ?? currentVersion?.directory;
		const underRoot = directory && managed(directory);
		add(directory, underRoot ? 'HPM · Current checkout' : 'Current checkout', 'Selected');
		add(globalFolder, 'Global HPM folder', 'HPM');
		for (const version of versions)
			add(version.directory, version.repository.split('/').at(-1) + ' · ' + version.version, 'HPM');
		for (const plugin of current?.plugins ?? []) {
			for (const source of plugin.sources ?? []) {
				if (source.exists)
					add(source.path, plugin.name || source.path, managed(source.path) ? 'HPM' : 'Library');
			}
		}
		for (const target of targets)
			for (const path of target.sourcePaths ?? []) add(path, target.packageFile, 'Used');
		return [...choices.values()];
	});
	function githubUrl(raw: string) {
		try {
			return parseGithubRepositoryUrl(raw).url;
		} catch {
			return '';
		}
	}
	async function refs(url: string): Promise<Choice[]> {
		const { choices } = await workspace({ action: 'refs', repository: url });
		return (choices ?? []).map((c) => ({
			label: c.kind === 'Commit' ? c.sha.slice(0, 12) : c.ref,
			detail: c.summary ?? c.sha.slice(0, 12),
			value: c.ref,
			group: c.kind,
			hash: c.sha
		}));
	}
	function options(values: string[]): Choice[] {
		return [...new Set(values)].map((v) => ({
			label: v,
			value: v,
			detail: 'Available version',
			group: 'Saved'
		}));
	}
	function fetchInventory() {
		if (!(storage || draft?.source) || !ready || inventoryLoading || inventoryReady) return;
		const token = generation;
		inventoryLoading = true;
		workspace({ action: 'inventory' })
			.then((data) => {
				if (info && generation === token) info.versions = data.versions ?? info.versions;
			})
			.catch((e) => {
				if (token === generation) error = String(e);
			})
			.finally(() => {
				if (token === generation) {
					inventoryReady = true;
					inventoryLoading = false;
				}
			});
	}
	$effect(fetchInventory);
	let related = $derived(
		existing.filter(
			(t) =>
				current?.plugins.find((p) => p.id === t.pluginId)?.repositoryUrl?.toLowerCase() ===
					draft?.revision?.repository.toLowerCase() && draft?.revision
		)
	);
	let source = $derived(existing.find((t) => t.packagePath === draft?.source));
	function affected(draft?: PackageDraft) {
		return installs.filter((i) =>
			draft?.source
				? targets.some((t) => t.installId === i.id && t.packagePath === draft?.source)
				: draft?.scopes.some((s) => matchesScope(i, s))
		);
	}
	let scopeInstalls = $derived(affected(draft));
	let versions = $derived(info?.versions ?? []);
	let currentVersion = $derived(
		versions.find((v) => draft?.source && v.references.includes(draft.source))
	);
	let persistedError = $state('');
	function persistDrafts() {
		if (!ready) return;
		try {
			localStorage.setItem(draftKey, JSON.stringify({ active, drafts }));
			persistedError = '';
		} catch {
			persistedError = 'Draft storage full. Changes are available only in this tab.';
		}
	}
	$effect(persistDrafts);
	function job(label: string, work: () => Promise<void>) {
		if (busy) return;
		busy = label;
		error = '';
		message = '';
		return work()
			.catch((e) => (error = e instanceof Error ? e.message : String(e)))
			.finally(() => (busy = ''));
	}
	async function refresh() {
		const data = await workspace({ action: 'info', light: true });
		generation++;
		inventoryReady = false;
		inventoryLoading = false;
		current = data.discovery;
		info = data.info;
		settingsDialogState.storage = info?.settings;
	}
	function select(id: string) {
		active = id;
		storage = false;
		showRepo = false;
		pending = undefined;
		error = '';
		message = '';
	}
	function add(input: Partial<PackageDraft> = {}, focus = true) {
		const next: PackageDraft = {
			file: 'Package.json',
			name: 'New config',
			text: '{\n  "enable": true\n}\n',
			original: '{\n  "enable": true\n}\n',
			scopes: input.source || input.remove ? [] : series.slice(0, 1),
			...input,
			id: crypto.randomUUID()
		};
		drafts.push(next);
		if (focus) select(next.id);
	}
	function removeDrafts(ids: string[]) {
		for (const id of ids) {
			loadingVersions.get(id)?.controller.abort();
			loadingVersions.delete(id);
			versionErrors.delete(id);
		}
		const index = drafts.findIndex((d) => d.id === active);
		drafts = drafts.filter((d) => !ids.includes(d.id));
		if (ids.includes(active)) {
			const next = drafts[Math.min(index, drafts.length - 1)]?.id ?? '';
			if (storage) active = next;
			else select(next);
		}
	}
	function repoForm(url: string, options: string[] = [], initial = '') {
		select('');
		queuedId = '';
		quickScope = series[0] ?? '';
		repoHash = '';
		repository = url;
		ref = initial || options[0] || 'HEAD';
		repoOptions = options;
		destination = '';
		showRepo = true;
	}
	async function loadFile(file: string) {
		const t = existing.find((t) => t.packagePath === file);
		if (!t) throw Error('The requested user package is unavailable. Rescan the Library.');
		const response = await runHoudiniPluginAction({
			action: 'get-config',
			raw: true,
			pluginId: t.pluginId,
			installId: t.installId,
			packagePath: file
		});
		return response.configText ?? JSON.stringify(response.config, null, 2);
	}
	async function editFile(file: string) {
		const prior = drafts.find((d) => d.source === file);
		if (prior) {
			select(prior.id);
			return;
		}
		const text = await loadFile(file);
		const name = existing.find((t) => t.packagePath === file)!.packageFile;
		add({ source: file, sourceText: text, file: name, name, text, original: text });
	}
	function duplicate(d: PackageDraft) {
		const text = withoutMetadata(d.text);
		add({
			name: d.name,
			file: d.file.replace(/\.json$/i, '-copy.json'),
			original: text,
			text,
			revision: d.revision,
			starter: d.starter,
			starterPath: d.starterPath
		});
	}
	function withoutMetadata(text: string) {
		try {
			return 'hpm' in configObject(text) ? changeKey(text, ['hpm'], undefined) : text;
		} catch {
			return text;
		}
	}
	function prepare(r: Revision, previous?: PackageDraft, focus = true) {
		const name = r.repository.split('/').at(-1) ?? 'Plugin';
		const file = name + '-' + r.ref.replace(/[^a-z0-9_.-]/gi, '-') + '.json';
		const change = {
			name,
			file,
			revision: r,
			text: r.text,
			original: r.text,
			starter: 'upstream' as const,
			starterPath: undefined
		};
		if (previous)
			Object.assign(previous, change, {
				file: previous.revision?.ref === r.ref ? previous.file : change.file
			});
		else add(change, focus);
	}
	function canReplace(d: PackageDraft) {
		return (
			d.text === d.original || window.confirm('Replace this draft’s edits with a fresh manifest?')
		);
	}
	async function switchVersion(d: PackageDraft, url: string, choice: Choice) {
		const last = loadingVersions.get(d.id);
		if (!last && !d.source && !canReplace(d)) return;
		last?.controller.abort();
		const controller = new AbortController();
		loadingVersions.set(d.id, { choice, controller });
		versionErrors.delete(d.id);
		pending = undefined;
		try {
			const { revision } = await workspace(
				{
					action: 'revision',
					repository: url,
					ref: choice.value,
					commit: choice.hash,
					root: d.revision?.root
				},
				controller.signal
			);
			if (controller.signal.aborted) return;
			if (!revision) throw Error('No manifest was returned for this version.');
			prepare(revision, d.source ? undefined : d, active === d.id && !storage && !showRepo);
		} catch (e) {
			if (!controller.signal.aborted)
				versionErrors.set(d.id, e instanceof Error ? e.message : String(e));
		} finally {
			if (loadingVersions.get(d.id)?.controller === controller) loadingVersions.delete(d.id);
		}
	}
	async function start(manifest?: string, previous?: PackageDraft, local?: StoredVersion) {
		if (previous && !canReplace(previous)) return;
		const { revision } = await workspace({
			action: 'revision',
			repository: previous?.revision?.repository ?? local?.repository ?? repository,
			ref: previous?.revision?.ref ?? ref,
			root: previous?.revision?.root ?? (destination.trim() || undefined),
			manifest,
			commit: previous?.revision?.commit ?? (!local ? repoHash || undefined : undefined),
			local:
				local?.directory ?? (previous?.revision?.local ? previous.revision.directory : undefined)
		});
		if (revision) {
			prepare(revision, previous);
			if (!previous && !local && queuedId) unstage(queuedId);
		}
	}
	async function chooseStarter(d: PackageDraft, file?: string) {
		if (!d.revision) return;
		if (
			d.text !== d.original &&
			!window.confirm('Replace this draft’s edits with the selected starting config?')
		)
			return;
		const baseline = file ? await loadFile(file) : d.revision.text;
		d.original = baseline;
		d.text = file ? retarget(withoutMetadata(baseline), d.revision.directory) : baseline;
		d.starter = file ? 'local' : 'upstream';
		d.starterPath = file;
	}
	async function apply(list: PackageDraft[], checkedDigest?: string) {
		if (writing || busy || !list.length || list.some((d) => loadingVersions.has(d.id))) return;
		const batch = $state.snapshot(list);
		applying = batch.map((d) => d.id);
		pending = undefined;
		message = error = '';
		const names = batch.map((d) => d.name + (d.revision ? ' ' + d.revision.ref : '')).join(', ');
		const kind = batch.some((d) => d.revision) ? 'install' : 'config';
		try {
			let digest = checkedDigest;
			if (!digest) {
				checking = true;
				const configs = batch.filter((d) => !d.remove && !d.downloadOnly);
				const visible = configs.find((d) => d.id === active);
				const early = visible ? readStatus?.().messages : undefined;
				if (early?.length && visible)
					pending = {
						batch,
						issues: early.map((m) => (batch.length > 1 ? visible.file + ' · ' + m : m)),
						warnings: []
					};
				const preview = pending;
				const issues = (
					await Promise.all(
						configs.map(async (d) => {
							const live = diagnostics.get(d.id)?.read();
							const messages = await draftIssues(
								d,
								installs.find((i) => i.id === live?.installId) ?? affected(d)[0] ?? installs[0],
								targets
									.filter((t) => t.packagePath && t.packagePath !== d.source)
									.map((t) => t.packageFile),
								live
							);
							return messages.map((m) => (batch.length > 1 ? d.file + ' · ' + m : m));
						})
					)
				).flat();
				if (preview && pending !== preview) return;
				if (configs.some((d) => !inspectPackageConfig(d.text).config)) {
					pending = {
						batch,
						issues: issues.length ? issues : ['Invalid package JSON.'],
						warnings: ['Fix the JSON before applying changes.']
					};
					return;
				}
				const { review } = await workspace({ action: 'review', drafts: batch });
				if (preview && pending !== preview) return;
				if (!review?.digest) throw Error('Could not validate the draft. Try again.');
				const warnings = consequences(review, batch);
				if (warnings.length || issues.length || preview) {
					pending = {
						batch,
						digest: review.digest,
						warnings,
						issues: issues.length ? issues : (early ?? [])
					};
					if (!applying.includes(active))
						message = 'Check warnings for ' + names + ' before applying.';
					return;
				}
				digest = review.digest;
			}
			checking = false;
			const result = await workspace({ action: 'apply', drafts: batch, digest });
			if (result.discovery) setLibraryDiscoveryCache(result.discovery);
			removeDrafts(applying);
			message = result.message ?? 'Applied';
			recordActivityEvent(
				{
					kind,
					status: 'success',
					title: (kind === 'install' ? 'Installed ' : 'Updated ') + names,
					detail: message
				},
				getActivityHistoryRetention()
			);
		} catch (e) {
			pending = undefined;
			recordActivityEvent(
				{
					kind,
					status: 'error',
					title: 'Could not apply ' + names,
					detail: String(e)
				},
				getActivityHistoryRetention()
			);
			error = names + ' · ' + (e instanceof Error ? e.message : String(e));
			return;
		} finally {
			applying = [];
			checking = false;
		}
		try {
			await refresh();
		} catch {
			error = 'Changes saved. Refresh the Library to reload the latest state.';
		}
	}
	async function undo() {
		const data = await workspace({ action: 'undo' });
		if (data.discovery) setLibraryDiscoveryCache(data.discovery);
		await refresh();
		message = data.message ?? 'Restored';
	}
	async function quickInstall() {
		await start();
		const next = drafts.at(-1);
		if (!next || !next.revision) return;
		next.scopes = quickScope ? [quickScope] : [];
		message = 'Check the target and config, then click Apply changes.';
	}
	async function openRecommended() {
		showRepo = false;
		busy = 'Preparing ' + (repository.split('/').at(-1) ?? 'plugin') + ' · ' + ref;
		try {
			await start();
		} catch (e) {
			showRepo = true;
			throw e;
		}
	}
	async function openQueued(queued: PluginDiscoveryCandidate) {
		const sorted = sortAndMarkLatestVersionOptions(queued.versions);
		const recommended =
			queued.pinnedTag ||
			queued.pinnedCommit ||
			queued.versions.find((v) => v.isLatest)?.value ||
			sorted[0]?.value ||
			queued.defaultBranch;
		repoForm(
			queued.repositoryUrl,
			sorted.map((v) => v.value),
			recommended
		);
		repoHash = queued.provenanceByVersion?.[recommended]?.commit ?? queued.pinnedCommit ?? '';
		queuedId = queued.id;
		await openRecommended();
	}
	function unstage(id: string) {
		pluginDiscoveryState.installQueue = pluginDiscoveryState.installQueue.filter(
			(c) => c.id !== id
		);
		pluginDiscoveryState.installCandidate = pluginDiscoveryState.installQueue[0] ?? null;
		pluginDiscoveryState.installDialogOpen = !!pluginDiscoveryState.installCandidate;
		pluginDiscoveryState.activeInstallKey = '';
		queuedId = '';
		persistInstallQueue();
	}
	onMount(() => {
		void job('Loading packages', async () => {
			await refresh();
			try {
				const saved = JSON.parse(localStorage.getItem(draftKey) ?? '{}');
				if (Array.isArray(saved.drafts)) {
					drafts = saved.drafts;
					active = saved.active ?? '';
				}
			} catch {
				message = 'Could not restore previous drafts.';
			}
			ready = true;
			const params = page.url?.searchParams ?? new URLSearchParams();
			const file = params.get('packagePath');
			const url = params.get('repository');
			if (file) {
				await editFile(file);
				return;
			}
			if (url) {
				repoForm(
					url,
					current?.plugins.find((p) => p.repositoryUrl === url)?.availableVersions,
					params.get('ref') ?? ''
				);
				await openRecommended();
				return;
			}
			if (params.has('storage')) {
				storage = true;
				return;
			}
			const queued = pluginDiscoveryState.installCandidate;
			if (queued) await openQueued(queued);
		});
	});
</script>

<div class="workspace">
	<header>
		<div>
			<h1>Configure</h1>
			<p>Packages and plugin versions</p>
		</div>
		<div class="actions">
			{#if info?.canUndo && !writing}<button
					disabled={!!busy}
					onclick={() => {
						if (
							window.confirm(
								'Restore files from the last applied change? New downloads will be retained.'
							)
						)
							void job('Restoring files', undo);
					}}><Undo2 /> Undo last change</button
				>{/if}
			<button
				disabled={!!busy}
				aria-pressed={storage}
				onclick={() => {
					pending = undefined;
					storage = !storage;
					showRepo = false;
				}}><FolderOpen /> Local versions</button
			>
			<button aria-haspopup="dialog" onclick={() => openSettingsDialog('Configure')}
				><Settings />Configure settings</button
			>
			{#if drafts.length > 1 && !confirmation && !storage && !showRepo}<button
					disabled={!!busy || writing || loadingVersions.size > 0}
					onclick={() => apply(drafts)}>Apply all ({drafts.length})</button
				>{/if}
			{#if draft && !storage && !confirmation}<button
					class="primary"
					disabled={!!busy || writing || !!switching}
					onclick={() => apply([draft!])}
					>{#if readStatus?.().messages.length}<CircleAlert
							aria-label="Config has issues"
						/>{:else}<Check />{/if}{locked ? 'Applying…' : 'Apply changes'}</button
				>{/if}
		</div>
	</header>
	{#if !switching && healthPanel && draft && !storage && !draft.remove && !draft.downloadOnly}{@render healthPanel()}{/if}
	{#if confirmation && !storage}
		{@const checked = confirmation}
		{#if checked.issues.length}
			<dialog
				class="issue-dialog"
				{@attach showIssues}
				aria-labelledby="config-issues-title"
				oncancel={() => (pending = undefined)}
			>
				<h2 id="config-issues-title">
					{checked.issues.length} config {checked.issues.length === 1 ? 'issue' : 'issues'}
				</h2>
				<div class="problems">
					{#if checking}<p role="status">Checking changes…</p>{/if}
					{#each checked.issues as issue, i (i)}<p>{issue}</p>{/each}
					{#each checked.warnings as warning (warning)}<p class="warn">{warning}</p>{/each}
				</div>
				<div class="actions">
					<button onclick={() => (pending = undefined)}>Cancel</button>
					{#if checked.digest}<button
							class="primary"
							onclick={() => apply(checked.batch, checked.digest)}>Apply anyway</button
						>{/if}
				</div>
			</dialog>
		{:else}
			<div role="alert" class="notice warn">
				{#each checked.warnings as warning (warning)}<p>{warning}</p>{/each}
				<div class="actions">
					<button
						class="primary"
						disabled={!!busy || writing}
						onclick={() => apply(checked.batch, checked.digest)}
						>Confirm {checked.batch.length === 1 ? 'changes' : 'all changes'}</button
					>
					<button onclick={() => (pending = undefined)}>Cancel</button>
				</div>
			</div>{/if}{/if}
	{#if busy}<p class="notice" role="status">{busy}…</p>{/if}
	{#if error || persistedError}<p class="notice warn" role="alert">
			{error || persistedError}
		</p>{/if}
	{#if message}<p class="notice" role="status">{message}</p>{/if}
	{#if ready}
		<fieldset class="body" disabled={!!busy}>
			<div class="columns">
				<aside>
					<button class="create" onclick={() => add()}><Plus /> Blank config</button>
					<button class="create" onclick={() => repoForm('')}><GitBranch /> From GitHub</button>
					<a href={resolve('discover')}>Discover plugins <ArrowRight /></a>
					<SearchPicker
						title="Package files"
						trigger={'Open config (' + existing.length + ')'}
						items={fileChoices}
						selected={draft?.source}
						disabled={!existing.length}
						onchoose={(item) => job('Opening config', () => editFile(item.value))}
					/>
					<h2>Drafts <span>{drafts.length}</span></h2>
					<div class="draft-list">
						{#each drafts as entry (entry.id)}{@const status = draftStatus(entry)}
							<div
								out:slide={{
									duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160
								}}
							>
								<button
									class="item"
									aria-pressed={!storage && entry.id === active}
									onclick={() => select(entry.id)}
									><FileJson /><span
										>{entry.downloadOnly ? entry.name : entry.file}<small
											>{entry.remove
												? 'Remove'
												: entry.source
													? 'Edit'
													: (entry.revision?.ref ?? 'New')}
											{entry.scopes.join(', ')}</small
										><small aria-live="polite">{status.label}</small></span
									>
									{#if (!entry.remove && !entry.downloadOnly) || status.busy}<span
											class={['card-health', { problem: status.count > 0 }]}
											>{#if status.busy}<LoaderCircle
													class="card-spinner"
												/>{:else if status.count}<CircleAlert />{:else}<CircleCheck />{/if}</span
										>{/if}
								</button>
							</div>{/each}
					</div>
					{#if pluginDiscoveryState.installQueue.length}
						<h2>Staged from Discover</h2>
						{#each pluginDiscoveryState.installQueue as candidate (candidate.id)}
							<div class="line">
								<button
									class="item"
									aria-pressed={showRepo && queuedId === candidate.id}
									onclick={() => job('Preparing plugin', () => openQueued(candidate))}
									>{candidate.name}</button
								>
								<button
									aria-label={'Unstage ' + candidate.name}
									onclick={() => unstage(candidate.id)}><Trash2 /></button
								>
							</div>
						{/each}
					{/if}
					{#if !switching && issuePanel && draft && !storage && !draft.remove && !draft.downloadOnly}{@render issuePanel()}{/if}
				</aside>
				<fieldset class="main" disabled={locked} aria-busy={locked}>
					{#if storage}
						<section class="panel">
							<h2>Local versions</h2>
							<p>
								Git checkouts on disk. Configure a checkout or archive an unused version. See
								Installs for job history.
							</p>
							{#if inventoryLoading}<p role="status">Checking local Git versions…</p>{/if}
							{#each versions as v (v.directory)}
								<div class="version">
									<div>
										<strong>{v.repository.split('/').at(-1)} · {v.version}</strong>
										<small>{v.commit.slice(0, 10)}</small>
										<p class={{ warn: !v.references.length }}>
											{v.references.length
												? v.references.length + ' config(s)'
												: 'Installed · No config found'}{!v.clean ? ' · Local changes' : ''}
										</p>
										<code>{v.directory}</code>
									</div>
									<div class="actions">
										<button
											onclick={() => job('Reading checkout', () => start(undefined, undefined, v))}
											>Configure</button
										>
										<button
											disabled={!!v.references.length || !v.clean}
											onclick={() =>
												add({
													file: v.version,
													name: v.version,
													remove: true,
													removeVersion: v.directory
												})}>Archive</button
										>
									</div>
								</div>
							{:else}{#if !inventoryLoading}<p>
										No managed checkouts found. Download a plugin version from GitHub to get
										started.
									</p>{/if}{/each}
						</section>
					{:else if showRepo}
						<section class="panel">
							<h2>Install from GitHub</h2>
							<label
								>Public repository<input
									bind:value={repository}
									oninput={() => {
										ref = 'HEAD';
										repoHash = '';
										repoOptions = [];
										queuedId = '';
									}}
									placeholder="https://github.com/owner/plugin"
								/></label
							>
							<div class="actions">
								<SearchPicker
									title="GitHub versions"
									trigger={'Choose version · ' + ref}
									selected={ref}
									items={options(repoOptions)}
									manual
									disabled={!githubUrl(repository)}
									load={() => refs(repository)}
									onchoose={(item) => {
										ref = item.value;
										repoHash = item.hash ?? '';
									}}
								/>
								{#if githubUrl(repository)}<a
										href={githubUrl(repository)}
										target="_blank"
										rel="noopener noreferrer">Open GitHub ↗</a
									>{/if}
							</div>
							<FolderField
								label="Custom plugin folder (optional)"
								{locations}
								bind:value={destination}
								placeholder={root + '/owner/plugin'}
							/>
							<p>
								Choose a GitHub version or keep HEAD for the default branch. Quick setup preselects
								a whole series.
							</p>
							<div class="actions">
								<button
									class="primary"
									disabled={!repository.trim() || !ref.trim()}
									onclick={() => job('Loading revision', () => start())}
									>Configure revision <ArrowRight /></button
								>
								{#if series.length}
									{#if series.length > 1}
										<select aria-label="Quick setup target" bind:value={quickScope}
											><option value="">Choose a series</option
											>{#each series as version (version)}<option value={version}>{version}</option
												>{/each}</select
										>
									{/if}
									<button
										disabled={!quickScope || !repository.trim() || !ref.trim()}
										onclick={() => job('Preparing draft', quickInstall)}
										>Quick setup{quickScope ? ' for ' + quickScope : ''}</button
									>
								{/if}
							</div>
						</section>
					{:else}
						{#each draft ? [draft] : [] as d (d.id)}{@const linked = current?.plugins.find((p) =>
								d.revision ? p.repositoryUrl === d.revision?.repository : p.id === source?.pluginId
							)}
							{@const url =
								d.revision?.repository ??
								(linked?.repositoryUrl && githubUrl(linked.repositoryUrl))}

							<section class="panel">
								<div class="heading">
									<h2>
										{switching
											? d.name + ' · ' + switching.label
											: d.remove
												? 'Remove'
												: d.source
													? 'Edit config'
													: d.revision
														? d.name +
															' · ' +
															(/^[0-9a-f]{40}$/i.test(d.revision.ref)
																? d.revision.ref.slice(0, 12)
																: d.revision.ref)
														: 'Create config'}
									</h2>
									<div class="actions">
										{#if !d.remove}
											<button
												disabled={!!switching}
												aria-label="Duplicate"
												title="Duplicate"
												onclick={() => duplicate(d)}><Copy /></button
											>
										{/if}
										<button
											aria-label="Discard"
											title="Discard"
											onclick={() => {
												if (
													window.confirm('Discard this draft? Files on disk will stay unchanged.')
												)
													removeDrafts([d.id]);
											}}><Trash2 /></button
										>
									</div>
								</div>
								<div class="setup">
									<div class="setup-fields">
										{#if switching}<div class="loading-details">
												<LoaderCircle class="animate-spin motion-reduce:animate-none" /><strong
													>{switching.label}</strong
												>
											</div>{:else if d.source}
											<code>{d.source}</code>
											{#if url}<a class="repo" href={url} target="_blank" rel="noopener noreferrer"
													>Open GitHub ↗</a
												>{/if}
											<label class="line"
												><input type="checkbox" bind:checked={d.remove} /> Remove config</label
											>
											{#if currentVersion}
												{@const version = currentVersion}
												<label class="line"
													><input
														type="checkbox"
														checked={!!d.removeVersion}
														onchange={(e) =>
															(d.removeVersion = e.currentTarget.checked
																? version.directory
																: undefined)}
													/> Archive plugin files when unreferenced</label
												>
											{/if}
										{:else if d.remove}<p>Archive this version after checking all references</p>
											<code>{d.removeVersion}</code>
										{:else}
											{#if d.revision}
												{@const r = d.revision}
												<div class="actions">
													<a
														class="repo"
														href={githubUrl(r.repository)}
														target="_blank"
														rel="noopener noreferrer"
														aria-label="Open GitHub"
														title={r.repository}
														><ExternalLink />{r.repository.replace('https://github.com/', '')}</a
													><code title={r.commit}>{r.commit.slice(0, 8)}</code>
												</div>

												<code>{r.directory}</code>
												{#if !r.local}
													<label class="line"
														><input type="checkbox" bind:checked={d.downloadOnly} /> Download only</label
													>
												{/if}
												{#if !d.downloadOnly}
													{#if r.files.length}
														<label
															>Source manifest<select
																value={r.manifest}
																onchange={(e) => {
																	const value = e.currentTarget.value;
																	void job('Loading manifest', () => start(value, d));
																}}
															>
																<option value="">Generate a config</option>
																{#each r.files as file (file)}<option value={file}>{file}</option
																	>{/each}</select
															></label
														>
													{/if}
													{#if r.generated}<p class="warn">Check the generated load path.</p>{/if}
												{/if}

												{#if !d.downloadOnly && related.length}
													<SearchPicker
														title="Existing configs"
														trigger="Use existing config"
														items={fileChoices.filter((c) =>
															related.some((t) => t.packagePath === c.value)
														)}
														selected={d.starterPath}
														onchoose={(choice) =>
															job('Reading local config', () => chooseStarter(d, choice.value))}
													/>
													{#if d.starter === 'local'}<code>{d.starterPath}</code><button
															onclick={() => job('Loading manifest', () => chooseStarter(d))}
															>Restore version manifest</button
														>{/if}
												{/if}
											{/if}
											{#if !d.downloadOnly}<label
													>Package filename<input
														bind:value={d.file}
														placeholder="Plugin.json"
													/></label
												>{/if}
										{/if}
									</div>
									{#if url && !d.remove}
										<SearchPicker
											title="GitHub versions"
											inline
											manual
											selected={switching?.value ??
												d.revision?.ref ??
												source?.resolvedVersion ??
												''}
											items={options([
												...(d.revision ? [d.revision.ref] : []),
												...(linked?.availableVersions ?? [])
											])}
											load={() => refs(url)}
											onchoose={(item) => void switchVersion(d, url, item)}
										/>
									{/if}
									{#if !d.downloadOnly && !d.remove}
										<div class="setup-fields targets">
											{#if d.source}
												<p>
													Affects {scopeInstalls.map(fullVersion).join(', ')}. Editing this file
													preserves its existing rules unless you change them.
												</p>
												<label
													>Activation
													<select
														value={d.activation ?? ''}
														onchange={(e) => {
															d.activation =
																e.currentTarget.value === 'enable'
																	? 'enable'
																	: e.currentTarget.value === 'disable'
																		? 'disable'
																		: undefined;
															if (!d.activation) d.scopes = [];
														}}
													>
														<option value="">Use the JSON rule</option>
														<option value="enable">Activate on selected builds</option>
														<option value="disable">Disable on selected builds</option>
													</select></label
												>
												{#if d.activation}
													<p>
														{d.activation === 'enable'
															? 'This overrides the enable rule on the selected builds. HPM will warn you before disabling another version.'
															: 'Only the selected builds will be excluded from this file.'}
													</p>
													<BuildPicker
														installs={scopeInstalls}
														selection={d.scopes}
														onchange={(values) => (d.scopes = values)}
													/>
												{/if}
											{:else}
												<BuildPicker
													{installs}
													selection={d.scopes}
													onchange={(values) => (d.scopes = values)}
												/>
											{/if}
										</div>
									{/if}
								</div>
							</section>
						{:else}<section class="panel empty">
								<FileJson />
								<h2>Choose a configuration</h2>
								<p>
									Use Open config to edit an existing file, start a blank config or choose a GitHub
									plugin.
								</p>
								<div class="actions">
									<button class="primary" onclick={() => repoForm('')}>Install from GitHub</button
									><button onclick={() => add()}>Create config</button>
								</div>
							</section>{/each}{/if}
					{#if switching && !storage && !showRepo}
						<div class="loading-editor" role="status" aria-label="Loading version config">
							<LoaderCircle class="animate-spin motion-reduce:animate-none" />
						</div>
					{:else if !storage && !showRepo && versionErrors.has(active)}<p role="alert" class="warn">
							{versionErrors.get(active)}
						</p>{/if}
					{#each drafts as d (d.id)}{#if !d.remove && !d.downloadOnly}
							{@const builds = affected(d)}<PackageEditor
								visible={!switching && d.id === active && !storage && !showRepo}
								draftId={d.id}
								activation={d.activation}
								scopes={d.scopes}
								{locked}
								{registerIssues}
								{loadPaths}
								text={d.text}
								original={d.original}
								source={d.source}
								checkout={d.revision?.directory}
								packageNames={[
									...new Set(
										targets
											.filter((t) => t.packagePath && t.packagePath !== d.source)
											.map((t) => t.packageFile.replace(/\.json$/i, ''))
									)
								].sort()}
								installs={builds.length ? builds : installs}
								onchange={(value) => (d.text = value)}
							/>
						{/if}
					{/each}
				</fieldset>
			</div>
		</fieldset>
	{/if}
</div>

<style>
	.loading-editor,
	.loading-details {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.6rem;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.loading-editor {
		min-height: 16rem;
	}
	.loading-editor :global(svg) {
		color: var(--accent-orange);
		width: 4.5rem;
		height: 4.5rem;
		stroke-width: 1.3;
	}
	.workspace {
		width: 100%;
		max-width: 1750px;
		margin: 0 auto;
		padding: 1rem 0 4rem;
		color: var(--text);
		font-size: 0.92rem;
	}
	header,
	.heading,
	.version,
	.actions,
	.line,
	button,
	a {
		display: flex;
		align-items: center;
		gap: 0.55rem;
	}
	header,
	.heading,
	.version {
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 1rem;
	}
	.actions,
	.line {
		flex-wrap: wrap;
	}
	header {
		border-bottom: 1px solid var(--line);
		padding-bottom: 1rem;
		margin-bottom: 1rem;
	}
	h1 {
		font-size: 1.55rem;
		font-weight: 700;
		letter-spacing: -0.04em;
	}
	h2 {
		overflow-wrap: anywhere;
		font-weight: 700;
		font-size: 1.07rem;
	}
	p,
	small {
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	small {
		display: block;
		font-size: 0.78rem;
	}
	button,
	a {
		min-height: 2.25rem;
		justify-content: center;
		cursor: pointer;
		border: 1px solid var(--line-strong);
		border-radius: 7px;
		background: transparent;
		padding: 0.45rem 0.8rem;
		font-size: 0.84rem;
		font-weight: 600;
		text-decoration: none;
		transition:
			background 0.15s,
			border-color 0.15s;
	}
	button :global(svg),
	a :global(svg),
	.line :global(svg) {
		width: 16px;
		height: 16px;
		flex: none;
	}
	a {
		border: 0;
		color: var(--text-muted);
	}
	button:hover:not(:disabled),
	a:hover {
		background: var(--hpm-hover-bg-strong);
		border-color: var(--accent-orange);
	}
	button:active:not(:disabled) {
		filter: brightness(0.82);
	}
	button:focus-visible,
	a:focus-visible,
	select:focus-visible,
	input:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
	button:disabled {
		opacity: 0.48;
		cursor: default;
	}
	button.primary,
	button:not(.item)[aria-pressed='true'] {
		background: var(--accent-orange);
		border-color: var(--accent-orange);
		color: var(--page);
	}
	button.primary:hover:not(:disabled),
	button:not(.item)[aria-pressed='true']:hover:not(:disabled) {
		background: color-mix(in srgb, var(--accent-orange), white 15%);
	}
	button:not(.item)[aria-pressed='true'] small {
		color: inherit;
	}
	.columns {
		display: grid;
		grid-template-columns: clamp(230px, 21vw, 320px) minmax(0, 1fr);
		gap: 1.2rem;
	}
	aside,
	.main,
	.panel {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: 0.85rem;
	}
	aside {
		gap: 0.45rem;
		border-right: 1px solid var(--line);
		padding-right: 1rem;
		max-height: calc(100dvh - 5rem);
		overflow: auto;
		position: sticky;
		top: 1rem;
		align-self: start;
	}
	aside h2 {
		font-size: 0.82rem;
		color: var(--text-muted);
		margin: 0.7rem 0 0.3rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.draft-list {
		flex: none;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.45rem;
		max-height: 38dvh;
		overflow: auto;
		padding: 3px;
		margin: -3px;
	}
	.item[aria-pressed='true'] {
		border-color: var(--accent-orange);
		box-shadow: inset 0 0 0 1px var(--accent-orange);
	}
	.draft-list .item {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		width: 100%;
		padding: 0.5rem 0.6rem;
	}
	.card-health {
		display: grid;
		place-items: center;
		align-self: stretch;
		border-left: 1px solid color-mix(in srgb, currentColor 22%, transparent);
		padding-left: 0.5rem;
	}
	.item .card-health {
		color: var(--hpm-success-text, #51c7a1);
	}
	.item .card-health.problem {
		color: var(--accent-orange);
	}
	.item :global(.card-spinner) {
		display: inline-block;
		vertical-align: middle;

		animation: card-spin 0.9s linear infinite;
	}
	@keyframes card-spin {
		to {
			transform: rotate(360deg);
		}
	}
	.item {
		justify-content: flex-start;
		text-align: left;
		overflow-wrap: anywhere;
		min-height: fit-content;
	}
	.panel {
		padding: 1.1rem;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--surface);
	}
	.setup {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
		gap: 0.9rem;
		align-items: start;
	}
	.setup-fields {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.55rem;
		min-width: 0;
	}
	.setup-fields .repo {
		min-height: auto;
		justify-content: start;
		padding: 0;
		color: var(--text);
		overflow-wrap: anywhere;
	}
	.targets {
		max-height: clamp(18rem, 38dvh, 26rem);
		overflow: auto;
		padding: 0.2rem;
	}
	.setup-fields code {
		overflow-wrap: anywhere;
	}
	.setup-fields .actions {
		gap: 0.4rem;
	}

	.setup-fields .line {
		font-size: 0.82rem;
	}
	.setup-fields label:not(.line),
	.panel > label:not(.line) {
		display: grid;
		gap: 0.28rem;
		color: var(--text-muted);
		font-size: 0.84rem;
	}
	input:not([type='checkbox']),
	select {
		min-width: 0;
		width: 100%;
		background: var(--page);
		border: 1px solid var(--line-strong);
		padding: 0.55rem 0.7rem;
		color: var(--text);
		border-radius: 6px;
	}
	input[type='checkbox'] {
		width: 1rem;
		height: 1rem;
		accent-color: var(--accent-orange);
	}
	.issue-dialog {
		width: min(27rem, 92vw);
		margin: auto;
		background: var(--surface-raised);
		color: inherit;
		border: 1px solid var(--line);
		border-radius: 10px;
		padding: 1.3rem;
		box-shadow: 0 18px 55px #0006;
	}
	.issue-dialog::backdrop {
		background: #0009;
	}
	.problems {
		max-height: 50vh;
		overflow: auto;
		overflow-wrap: anywhere;
		margin: 1rem 0;
	}
	.issue-dialog .actions {
		justify-content: flex-end;
	}
	.notice {
		background: var(--surface-raised);
		padding: 0.8rem 1rem;
		margin-bottom: 1rem;
		border-radius: 6px;
	}
	.warn {
		color: var(--hpm-warning-text);
	}
	.version {
		border-top: 1px solid var(--line);
		padding-top: 0.9rem;
	}
	.main:disabled {
		opacity: 0.72;
		pointer-events: none;
	}
	.notice.warn p {
		color: inherit;
	}
	code {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		color: var(--text-muted);
		font-size: 0.82rem;
	}
	.empty {
		align-items: center;
		justify-content: center;
		min-height: 45vh;
		text-align: center;
	}
	.empty :global(svg) {
		width: 42px;
		height: 42px;
		color: var(--accent-orange);
	}
	.body:disabled {
		opacity: 0.66;
		pointer-events: none;
	}
	@media (max-width: 740px) {
		.columns {
			grid-template-columns: 1fr;
		}
		aside {
			position: static;
			border: 0;
			max-height: none;
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			padding: 0;
			overflow: visible;
		}
		aside > :global(*) {
			grid-column: 1 / -1;
		}
		aside .create {
			grid-column: auto;
			padding-inline: 0.35rem;
		}
		.draft-list {
			max-height: 8rem;
		}
		.panel {
			padding: 0.75rem;
		}
	}
</style>
