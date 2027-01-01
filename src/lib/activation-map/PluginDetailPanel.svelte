<script lang="ts">
	import {
		Check,
		CircleCheck,
		CloudDownload,
		Archive,
		Trash2,
		Power,
		Unlink,
		Cog,
		FileCog,
		FolderCode,
		FolderHeart,
		GitCommitHorizontal,
		Globe,
		GlobeOff,
		HardDriveDownload,
		LoaderCircle,
		RefreshCw,
		Square,
		Tag,
		FolderOpen,
		Copy,
		Settings,
		TriangleAlert
	} from '@lucide/svelte';
	import { hasTargetIssues } from '#lib/houdini/known-issues.ts';
	import type { InstallDialogState } from '#lib/plugin-install/types.ts';
	import type { PluginSource, PluginRecord } from '#lib/houdini/types.ts';
	import type { ActivationTarget, HoudiniInstall } from './types';
	import {
		installedVersionLabel,
		installBuildLabels,
		targetSeries,
		githubTagUrl,
		isGitTagVersion,
		localSourceCards,
		type PluginDetailAction,
		type PluginDetailActionState,
		type PluginTargetGroup
	} from './plugin-detail';
	import { hconfigCounts, isOfficialPlugin, statusLabel } from './model';
	import { runHoudiniPluginAction } from '#lib/houdini/client.ts';
	import { openSettingsDialog } from '../settings/settings-dialog.svelte';
	import HconfigDialog from './HconfigDialog.svelte';

	let {
		plugin,
		officialPlugins,
		install,
		selectedTargets,
		pluginTargetGroups,
		pluginGitSource,
		pluginVersions,
		pluginUpdates,
		activationInstalls,
		activationPlugins,
		isScanActive,
		isInstallScanWorking,
		pluginScanState,
		pluginActionState,
		gitSyncState,
		gitSyncMessage,
		installState,
		installMessage,
		onRescanPluginConfigs,
		onRescanInstall,
		onSyncGit,
		onPluginAction,
		onOpenTargetConfig,
		onOpenTargetIssueDetails,
		onOpenInstallDialog,
		onOpenInstallPath,
		onSelectPlugin,
		onHconfigEvent
	}: {
		plugin?: PluginRecord;
		officialPlugins: PluginRecord[];
		install?: HoudiniInstall;
		selectedTargets: ActivationTarget[];
		pluginTargetGroups: PluginTargetGroup[];
		pluginGitSource?: PluginSource;
		pluginVersions: string[];
		pluginUpdates: string[];
		activationInstalls: HoudiniInstall[];
		activationPlugins: PluginRecord[];
		isScanActive: boolean;
		isInstallScanWorking: boolean;
		pluginScanState: PluginDetailActionState;
		pluginActionState: PluginDetailActionState;
		gitSyncState: PluginDetailActionState;
		gitSyncMessage: string;
		installState: InstallDialogState;
		installMessage: string;
		onRescanPluginConfigs: () => void | Promise<void>;
		onRescanInstall: () => boolean | Promise<boolean>;
		onSyncGit: () => void | Promise<void>;
		onPluginAction: (request: PluginDetailAction) => void | Promise<void>;
		onOpenTargetConfig: (install: HoudiniInstall, target: ActivationTarget) => void;
		onOpenTargetIssueDetails: (install: HoudiniInstall, target: ActivationTarget) => void;
		onOpenInstallDialog: () => void | Promise<void>;
		onOpenInstallPath: (path: string) => void | Promise<void>;
		onSelectPlugin: (pluginId: string) => void;
		onHconfigEvent: (event: { status: 'success' | 'error' | 'cancelled'; detail: string }) => void;
	} = $props();

	let copied = $state(''),
		failed = $state('');
	async function copyPath(path: string) {
		copied = failed = '';
		try {
			await navigator.clipboard.writeText(path);
			copied = path;
		} catch {
			failed = path;
		}
		setTimeout(() => {
			if (copied === path) copied = '';
			if (failed === path) failed = '';
		}, 1800);
	}
	function directory(path: string) {
		return path.replace(/[\\/][^\\/]+$/, '');
	}
	let openingPath = $state('');
	async function openHconfigFolder(path: string) {
		openingPath = path;
		try {
			await Promise.all([
				onOpenInstallPath(path),
				new Promise((resolve) => setTimeout(resolve, 550))
			]);
		} finally {
			if (openingPath === path) openingPath = '';
		}
	}
	let toggling = $state<string | null>(null);
	function pending(target: ActivationTarget) {
		return (
			!!target.packagePath && toggling === target.packagePath && pluginActionState === 'working'
		);
	}
	async function toggle(
		target: ActivationTarget,
		request: Extract<PluginDetailAction, { action: 'set-enabled' }>
	) {
		toggling = target.packagePath;
		try {
			await onPluginAction(request);
		} finally {
			toggling = null;
		}
	}
	function stopActionPropagation(event: MouseEvent) {
		event.stopPropagation();
	}

	function isOfficialTarget(target: ActivationTarget) {
		const plugin = activationPlugins.find((item: PluginRecord) => item.id === target.pluginId);
		return plugin ? isOfficialPlugin(plugin) : false;
	}

	const sourceActions = [
		{ mode: 'disable', label: 'Disable configs', icon: Power },
		{ mode: 'unlink', label: 'Unlink configs', icon: Unlink },
		{ mode: 'archive', label: 'Archive source', icon: Archive },
		{ mode: 'recycle', label: 'Delete to Recycle Bin', icon: Trash2 }
	] as const;
	let series = $derived(targetSeries(pluginTargetGroups));
	let installTargets = $derived(
		selectedTargets.filter(
			(target: ActivationTarget) =>
				target.packagePath !== null &&
				activationPlugins.some((plugin: PluginRecord) => plugin.id === target.pluginId)
		)
	);
	let userInstallTargets = $derived(
		installTargets.filter((target: ActivationTarget) => !isOfficialTarget(target))
	);
	let hconfigOutput = $state<{
		installId: string;
		raw: string;
		expanded: string | null;
		capturedAt: string | null;
	} | null>(null);
	let stagedHconfigOutput = $derived.by(() =>
		install?.hconfigOutput !== undefined
			? {
					installId: install.id,
					raw: install.hconfigOutput,
					expanded: install.hconfigExpandedOutput ?? null,
					capturedAt: install.hconfigOutputCapturedAt ?? install.scannedAt
				}
			: null
	);
	let dialogHconfigOutput = $derived.by(() => {
		if (!hconfigOutput) return stagedHconfigOutput;
		if (!stagedHconfigOutput || hconfigOutput.installId !== stagedHconfigOutput.installId) {
			return hconfigOutput;
		}
		if (!hconfigOutput.capturedAt || !stagedHconfigOutput.capturedAt) return hconfigOutput;
		return new Date(hconfigOutput.capturedAt) >= new Date(stagedHconfigOutput.capturedAt)
			? hconfigOutput
			: stagedHconfigOutput;
	});
	let hconfigDialogOpen = $state(false);
	let hconfigState = $state<'idle' | 'working'>('idle');
	let hconfigStageScanState = $state<'idle' | 'working'>('idle');
	let hconfigFreshForOpen = $state(false);
	let hconfigController: AbortController | null = null;
	let configuringTargetKey = $state<string | null>(null);
	let remoteConfigureOpening = $state(false);

	async function openRemoteConfigure() {
		if (remoteConfigureOpening || installState === 'working') return;
		remoteConfigureOpening = true;
		try {
			await onOpenInstallDialog();
		} finally {
			remoteConfigureOpening = false;
		}
	}

	async function runInstallHconfig(clearOutput = false) {
		if (!install) return;
		if (hconfigState === 'working') {
			hconfigDialogOpen = true;
			return;
		}
		hconfigDialogOpen = true;
		hconfigFreshForOpen = true;
		if (clearOutput || hconfigOutput?.installId !== install.id) {
			const previousCapturedAt =
				hconfigOutput?.installId === install.id ? (hconfigOutput?.capturedAt ?? null) : null;
			hconfigOutput = {
				installId: install.id,
				raw: 'Running hconfig...',
				expanded: null,
				capturedAt: clearOutput ? previousCapturedAt : null
			};
		}
		hconfigState = 'working';
		hconfigController = new AbortController();
		try {
			const result = await runHoudiniPluginAction(
				{ action: 'run-hconfig', installId: install.id, expandShortPaths: true },
				hconfigController.signal
			);
			const rawOutput = result.rawOutput ?? result.output ?? result.message;
			hconfigOutput = {
				installId: install.id,
				raw: rawOutput,
				expanded: result.expandedOutput ?? null,
				capturedAt: new Date().toISOString()
			};
			hconfigFreshForOpen = true;
			onHconfigEvent({ status: 'success', detail: result.message });
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') {
				onHconfigEvent({ status: 'cancelled', detail: 'Hconfig execution cancelled' });
			} else {
				const message = error instanceof Error ? error.message : String(error);
				hconfigOutput = {
					installId: install.id,
					raw: message,
					expanded: null,
					capturedAt: new Date().toISOString()
				};
				hconfigFreshForOpen = false;
				onHconfigEvent({ status: 'error', detail: message });
			}
		} finally {
			hconfigController = null;
			hconfigState = 'idle';
		}
	}

	function openHconfigDialog() {
		if (!install) return;
		hconfigDialogOpen = true;
		hconfigFreshForOpen = false;
		if (hconfigOutput?.installId !== install.id) {
			if (stagedHconfigOutput?.installId === install.id) {
				hconfigOutput = stagedHconfigOutput;
			} else {
				void runInstallHconfig();
			}
		}
	}

	async function refreshHconfigFromInstallScan() {
		if (!install || isInstallScanWorking || hconfigStageScanState === 'working') return;
		const previousOutput = hconfigOutput;
		hconfigFreshForOpen = true;
		hconfigOutput = {
			installId: install.id,
			raw: 'Running hconfig...',
			expanded: null,
			capturedAt: dialogHconfigOutput?.capturedAt ?? null
		};
		hconfigStageScanState = 'working';
		try {
			const refreshed = await onRescanInstall();
			if (!refreshed) {
				hconfigOutput = previousOutput;
				hconfigFreshForOpen = false;
			}
		} finally {
			hconfigStageScanState = 'idle';
		}
	}

	function closeHconfigDialog() {
		hconfigController?.abort();
		hconfigController = null;
		hconfigState = 'idle';
		hconfigDialogOpen = false;
		hconfigFreshForOpen = false;
	}
</script>

{#snippet directoryRow(label: string, path: string)}
	<div class="directory-row">
		<button
			type="button"
			class="node-action-button icon-action-button"
			aria-label={'Open ' + label + ' folder'}
			data-tooltip="Open folder"
			onclick={() => void onOpenInstallPath(path)}><FolderOpen size={16} /></button
		>
		<button
			type="button"
			class="path-fact"
			title="Copy path"
			aria-label={'Copy ' + label + ' path ' + path}
			onclick={() => void copyPath(path)}
		>
			<span
				>{label}
				<span aria-live="polite"
					>{copied === path ? 'Copied' : failed === path ? 'Copy failed' : ''}</span
				></span
			><code>{path}</code></button
		>
	</div>
{/snippet}

{#snippet rescanPluginConfigsButton(className = '')}
	<button
		type="button"
		class={['node-action-button', 'icon-action-button', 'plugin-rescan-button', className]}
		aria-busy={pluginScanState === 'working'}
		aria-label={pluginScanState === 'working'
			? 'Rescanning plugin configs'
			: 'Rescan plugin configs'}
		data-tooltip={pluginScanState === 'working'
			? 'Rescanning plugin configs'
			: 'Rescan plugin configs'}
		disabled={isScanActive || pluginScanState === 'working'}
		onclick={(event) => {
			stopActionPropagation(event);
			void onRescanPluginConfigs();
		}}
	>
		<RefreshCw size={18} strokeWidth={1.8} aria-hidden="true" />
	</button>
{/snippet}

<aside class="detail-panel" aria-live="polite">
	{#if plugin}
		<div class="plugin-header">
			<div>
				<h3>{plugin.name}</h3>
				{#if plugin.author}
					<span class="node-author">{plugin.author}</span>
				{/if}
			</div>
		</div>
		<div class="detail-meta">
			{@render rescanPluginConfigsButton('detail-meta-item')}
			{#if plugin.repositoryUrl}
				<a
					class="detail-meta-item detail-meta-link"
					href={plugin.repositoryUrl}
					target="_blank"
					rel="external noopener noreferrer"
					aria-label="Open remote repository"
					data-tooltip="Open remote repository"
				>
					<Globe class="detail-meta-icon" size={22} strokeWidth={1.8} aria-hidden="true" />
				</a>
			{:else}
				<span
					class="detail-meta-item is-negative"
					role="img"
					aria-label="No remote repository"
					data-tooltip="No remote repository"
				>
					<GlobeOff class="detail-meta-icon" size={22} strokeWidth={1.8} aria-hidden="true" />
				</span>
			{/if}
			<span
				class={['detail-meta-item version-control-meta', { 'is-negative': !pluginGitSource }]}
				role="img"
				aria-label={pluginGitSource
					? `Version controlled${pluginGitSource.gitBranch ? `, ${pluginGitSource.gitBranch}` : ''}: ${installedVersionLabel(plugin)} branch`
					: 'No version control'}
				data-tooltip={pluginGitSource
					? pluginGitSource.gitBranch
						? `Version controlled, ${pluginGitSource.gitBranch} branch`
						: 'Version controlled'
					: 'No version control'}
			>
				<GitCommitHorizontal
					class="detail-meta-icon"
					size={22}
					strokeWidth={1.8}
					aria-hidden="true"
				/>
				{#if pluginGitSource && plugin.installedVersions?.length}
					<span class="detail-meta-version-box">
						{#if pluginGitSource.gitTag}
							<Tag size={13} strokeWidth={2} aria-hidden="true" />
						{/if}
						<strong class="detail-meta-version">{installedVersionLabel(plugin)}</strong>
					</span>
				{/if}
				{#if pluginGitSource?.gitBranch}
					<span class="detail-meta-branch">{pluginGitSource.gitBranch}</span>
				{/if}
			</span>
		</div>
		{@const cards = localSourceCards(plugin.sources ?? [], pluginTargetGroups)}
		{#if cards.length}
			<section class="panel-section source-list" aria-labelledby="local-sources-title">
				<div class="panel-section-heading">
					<div>
						<h4 id="local-sources-title">Local Sources</h4>
						<p>Configs and search paths at the last hconfig scan</p>
					</div>
					<strong class="panel-section-count">{cards.length}</strong>
				</div>
				<div class="target-list">
					{#each cards as { source, configs } (source.path)}
						<div class="target-item target-item-actions source-item">
							<div class="target-actions">
								<div
									class="node-action-row"
									aria-label={`${source.version ?? 'Source'} plugin actions`}
								>
									<button
										type="button"
										class="node-action-button icon-action-button"
										aria-label={`Open plugin folder for ${plugin.name} at ${source.path}`}
										data-tooltip={source.exists ? 'Open plugin folder' : 'Folder missing'}
										disabled={!source.exists || isScanActive || pluginActionState === 'working'}
										onclick={(event) => {
											stopActionPropagation(event);
											void onPluginAction({ action: 'open-source', sourcePath: source.path });
										}}
									>
										<FolderHeart
											class="detail-meta-icon"
											size={22}
											strokeWidth={1.8}
											aria-hidden="true"
										/>
									</button>
								</div>
							</div>
							<div>
								<div class="source-version-label">
									{#if pluginGitSource?.gitTag}
										<Tag size={13} strokeWidth={2} aria-hidden="true" />
									{/if}
									<strong>{source.version ?? 'Unversioned source'}</strong>
								</div>
								<small>{source.path}</small>{#if !source.exists}<strong class="missing-source"
										>Folder missing</strong
									>{/if}
								{#if source.exists}<details class="source-options">
										<summary>Remove source…</summary>
										<div class="source-actions">
											{#each sourceActions as { mode, label, icon: Icon } (mode)}
												<button
													type="button"
													disabled={isScanActive || pluginActionState === 'working'}
													onclick={(event) => {
														stopActionPropagation(event);
														void onPluginAction({
															action: 'remove-source',
															sourcePath: source.path,
															mode
														});
													}}><Icon size={13} />{label}</button
												>
											{/each}
										</div>
										<small
											>Disable keeps the JSON files. Unlink removes them and keeps the folder.
											Archive and Delete also remove the linked configs and require a clean managed
											checkout.</small
										>
									</details>{/if}
								{#if configs.length}
									<div
										class="source-target-versions"
										aria-label={`Houdini configs pointing to ${source.path}`}
									>
										<span>Configs:</span>
										{#each configs as sourceTarget (sourceTarget.representativeInstall.id + sourceTarget.target.packagePath)}
											<button
												type="button"
												class="source-version-button"
												data-load={sourceTarget.inSearchPath === false
													? undefined
													: sourceTarget.target.loadState}
												title={sourceTarget.target.packagePath ?? ''}
												aria-label={`Edit ${plugin.name} config for Houdini ${sourceTarget.representativeInstall.version}`}
												disabled={isScanActive || pluginActionState === 'working'}
												onclick={() =>
													onOpenTargetConfig(
														sourceTarget.representativeInstall,
														sourceTarget.target
													)}
											>
												{sourceTarget.installs.map((i) => i.version + '.' + i.build).join(', ')} · {sourceTarget
													.target.packageFile} · {sourceTarget.target.loadState ??
													'Unverified'}{sourceTarget.inSearchPath === undefined
													? ''
													: sourceTarget.inSearchPath
														? ' · In search path'
														: ' · Outside search path'}
											</button>
										{/each}
									</div>
								{/if}
							</div>
						</div>
					{/each}
				</div>
			</section>
		{/if}
		{#if plugin.repositoryUrl || pluginVersions.length || installMessage}
			<div class="panel-section plugin-actions">
				<div class="panel-section-heading remote-source-heading m-0">
					<div>
						<h4 id="remote-sources-title">Remote Source</h4>
						<p>Derived from /.git</p>
					</div>
				</div>
				<div class="remote-source-block">
					<div class="remote-source-actions">
						{#if plugin.repositoryUrl}
							<button
								type="button"
								class="sync-button"
								aria-label="Sync Git"
								disabled={isScanActive || gitSyncState === 'working'}
								data-tooltip="Sync git metadata"
								onclick={(event) => {
									stopActionPropagation(event);
									void onSyncGit();
								}}
							>
								<CloudDownload
									class="detail-meta-icon"
									size={22}
									strokeWidth={1.8}
									aria-hidden="true"
								/>
							</button>
							<a
								class="source-button"
								href={plugin.repositoryUrl}
								aria-label="Open source"
								target="_blank"
								rel="external noopener noreferrer"
								data-tooltip="Open remote repository"
							>
								<Globe class="detail-meta-icon" size={22} strokeWidth={1.8} aria-hidden="true" />
							</a>
						{/if}
						{#if pluginVersions.length}
							{#if pluginUpdates.length}
								<span class="new-version-note">
									New:
									{#if pluginGitSource?.availableVersions?.includes(pluginUpdates[0])}
										<Tag size={13} strokeWidth={2} aria-hidden="true" />
									{/if}
									<span>{pluginUpdates[0]}</span>
								</span>
							{/if}
							<button
								type="button"
								class="install-button"
								aria-label={`Install or update ${plugin.name} in Configure page`}
								disabled={installState === 'working' || remoteConfigureOpening}
								onclick={() => void openRemoteConfigure()}
								data-tooltip="Install or update in Configure page"
							>
								<HardDriveDownload class="install-icon" />
								<Cog
									class={remoteConfigureOpening
										? 'configure-opening-icon install-icon'
										: 'install-icon'}
								/>
							</button>
						{/if}
					</div>
					{#if gitSyncMessage}
						<p class={['git-sync-message', `is-${gitSyncState}`]} aria-live="polite">
							{gitSyncMessage}
						</p>
					{/if}
				</div>
				{#if installMessage}
					<p class={['install-message', `is-${installState}`]} aria-live="polite">
						{installMessage}
					</p>
				{/if}
			</div>
		{/if}
		<section class="panel-section target-section" aria-labelledby="target-installs-title">
			<div class="panel-section-heading">
				<div>
					<h4 id="target-installs-title">Target installs</h4>
					<p>Package status by Houdini version</p>
				</div>
				<div class="target-section-heading-actions">
					{@render rescanPluginConfigsButton('target-rescan-button')}
					<strong class="panel-section-count">{series.length}</strong>
				</div>
			</div>
			<div class="target-list">
				{#each series as row (row.version)}
					<section class="series-card" aria-label={'Houdini ' + row.version + ' configs'}>
						<h5>
							Houdini {row.version}<span
								>{row.configs.length} {row.configs.length === 1 ? 'config' : 'configs'}</span
							>
						</h5>
						{#each row.configs as variants (variants[0].target.packagePath)}
							{@const group = variants.find((g) => hasTargetIssues(g.target)) ?? variants[0]}
							{@const currentInstall = group.representativeInstall}
							{@const target = group.target}
							{@const sourcePaths = target.sourcePaths ?? []}
							{@const targetVersion = target.artifactVersion ?? ''}
							{@const targetTagUrl = githubTagUrl(plugin?.repositoryUrl, targetVersion)}
							{@const existingSourcePath = plugin?.sources?.find(
								(source: PluginSource) => source.exists && sourcePaths.includes(source.path)
							)?.path}
							<div class={['target-item', 'target-item-actions', `target-item-${target.status}`]}>
								<div class="target-actions target-primary-actions">
									<div
										class="node-action-row"
										aria-label={`${currentInstall.label} primary actions`}
									>
										<button
											type="button"
											class={[
												'node-action-button',
												'toggle-action',
												target.status === 'enabled' ? 'is-enabled' : 'is-disabled',
												['warning', 'incompatible', 'missing'].includes(target.status)
													? 'is-config-error'
													: ''
											]}
											aria-label={`${target.status === 'enabled' ? 'Disable' : 'Enable'} plugin for ${currentInstall.label}`}
											aria-busy={pending(target)}
											data-tooltip={`${target.status === 'enabled' ? 'Disable' : 'Enable'} plugin`}
											disabled={isScanActive ||
												pluginActionState === 'working' ||
												['warning', 'incompatible', 'missing'].includes(target.status)}
											onclick={(event) => {
												stopActionPropagation(event);
												if (
													target.conditional ||
													group.installs.length > 1 ||
													variants.length > 1
												) {
													void onOpenTargetConfig(currentInstall, target);
													return;
												}
												void toggle(target, {
													action: 'set-enabled',
													...(target.packagePath ? { packagePath: target.packagePath } : {}),
													installId: currentInstall.id,
													enabled: target.status !== 'enabled'
												});
											}}
										>
											{#if pending(target)}<RefreshCw
													class="action-icon animate-spin motion-reduce:animate-none"
													size={18}
													aria-hidden="true"
												/>{:else if target.status === 'enabled'}
												<Check class="action-icon" size={18} strokeWidth={2.2} aria-hidden="true" />
											{:else}
												<Square
													class="action-icon"
													size={18}
													strokeWidth={2.2}
													aria-hidden="true"
												/>
											{/if}
										</button>
										<div class="file-actions">
											<button
												type="button"
												class={[
													'node-action-button icon-action-button',
													{ 'issue-config-button': hasTargetIssues(target) }
												]}
												aria-label={'Configure ' +
													currentInstall.label +
													(pluginTargetGroups.filter(
														(g) => g.representativeInstall.label === currentInstall.label
													).length > 1
														? ' · ' + target.packageFile + ' · ' + currentInstall.build
														: '')}
												data-tooltip="Configure"
												disabled={isScanActive || pluginActionState === 'working'}
												onclick={(event) => {
													stopActionPropagation(event);
													configuringTargetKey = `${currentInstall.id}:${target.packageFile}:${target.packagePath ?? ''}`;
													void onOpenTargetConfig(currentInstall, target);
													window.setTimeout(() => {
														if (
															configuringTargetKey ===
															`${currentInstall.id}:${target.packageFile}:${target.packagePath ?? ''}`
														) {
															configuringTargetKey = null;
														}
													}, 3000);
												}}
											>
												<Cog
													class={configuringTargetKey ===
													`${currentInstall.id}:${target.packageFile}:${target.packagePath ?? ''}`
														? 'configure-opening-icon'
														: ''}
													size={22}
													strokeWidth={1.8}
													aria-hidden="true"
												/>
											</button>
											<button
												type="button"
												class={[
													'node-action-button',
													'icon-action-button',
													target.usesLegacyPath ||
													['warning', 'incompatible', 'missing'].includes(target.status)
														? 'issue-config-button'
														: ''
												]}
												aria-label={`Open JSON config for ${currentInstall.label}`}
												data-tooltip="Open JSON config"
												disabled={isScanActive ||
													pluginActionState === 'working' ||
													!target.packagePath ||
													(target.status === 'missing' &&
														!target.stalePaths?.length &&
														!target.missingPaths?.length)}
												onclick={(event) => {
													stopActionPropagation(event);
													void onPluginAction({
														action: 'open-config',
														...(target.packagePath ? { packagePath: target.packagePath } : {}),
														installId: currentInstall.id
													});
												}}
											>
												<FileCog size={22} strokeWidth={1.8} aria-hidden="true" />
											</button>
											<button
												type="button"
												class="node-action-button icon-action-button"
												aria-label={`Open packages folder for ${currentInstall.label}`}
												data-tooltip="Open packages folder"
												disabled={isScanActive || pluginActionState === 'working'}
												onclick={(event) => {
													stopActionPropagation(event);
													void onPluginAction({
														action: 'open-package-folder',
														installId: currentInstall.id
													});
												}}
											>
												<FolderCode
													class="detail-meta-icon"
													size={22}
													strokeWidth={1.8}
													aria-hidden="true"
												/>
											</button>
											<button
												type="button"
												class="node-action-button icon-action-button target-plugin-folder-button"
												aria-label={`Open plugin folder for ${plugin.name} in ${currentInstall.label} at ${existingSourcePath ?? sourcePaths[0] ?? 'No configured path'}`}
												data-tooltip={existingSourcePath
													? 'Open plugin folder'
													: 'Plugin folder unavailable'}
												disabled={isScanActive ||
													pluginActionState === 'working' ||
													!existingSourcePath}
												onclick={() => {
													if (existingSourcePath) {
														void onPluginAction({
															action: 'open-source',
															sourcePath: existingSourcePath
														});
													}
												}}
											>
												<FolderHeart size={18} strokeWidth={1.8} aria-hidden="true" />
											</button>
										</div>
									</div>
								</div>
								<div class="target-install-label">
									<strong title={target.packagePath ?? undefined}>{target.packageFile}</strong>
									{#if targetTagUrl}
										<a
											class="target-plugin-version target-plugin-version-link"
											href={targetTagUrl}
											target="_blank"
											rel="external noopener noreferrer"
											aria-label={`Open ${target.artifactVersion} release on GitHub`}
											data-version-kind="tag"
										>
											<Tag size={13} strokeWidth={2} aria-hidden="true" />
											{target.artifactVersion}
										</a>
									{:else}
										<span
											class="target-plugin-version"
											role="img"
											aria-label={targetVersion && isGitTagVersion(targetVersion)
												? 'Tagged version'
												: targetVersion
													? 'Untagged commit version'
													: 'Unresolved version'}
											data-version-kind={targetVersion && isGitTagVersion(targetVersion)
												? 'tag'
												: targetVersion
													? 'commit'
													: 'unknown'}
										>
											{#if targetVersion && isGitTagVersion(targetVersion)}
												<Tag size={13} strokeWidth={2} aria-hidden="true" />
											{:else if targetVersion}
												<GitCommitHorizontal size={13} strokeWidth={2} aria-hidden="true" />
											{/if}
											{target.artifactVersion ?? 'Version unresolved'}
										</span>
									{/if}
									{#if !sourcePaths.length}
										<small class="target-plugin-location">No plugin source configured</small>
									{/if}
									<div class="target-builds" aria-label="Install builds">
										{#each variants as variant (variant.representativeInstall.id)}{#each installBuildLabels(variant.installs) as build (build)}
												<span data-tooltip={`Build ${build}`}
													><strong>{build}</strong> · {statusLabel(variant.target.status)}</span
												>{/each}{/each}
									</div>
								</div>
								<div class="target-actions target-status-actions">
									{#if hasTargetIssues(target)}
										<button
											type="button"
											class="node-action-button icon-action-button issue-config-button"
											aria-label={`Open issue list for ${currentInstall.label}`}
											data-tooltip="Open issue list"
											disabled={isScanActive || pluginActionState === 'working'}
											onclick={(event) => {
												stopActionPropagation(event);
												onOpenTargetIssueDetails(currentInstall, target);
											}}
										>
											<TriangleAlert size={18} strokeWidth={1.9} aria-hidden="true" />
										</button>
									{/if}
									<div
										class="node-action-row"
										aria-label={`${currentInstall.label} plugin actions`}
									>
										{#if ['warning', 'incompatible', 'missing'].includes(target.status)}
											<button
												type="button"
												class="node-action-button icon-action-button issue-refresh-button"
												aria-busy={pluginScanState === 'working'}
												aria-label={`Rescan config for ${currentInstall.label}`}
												data-tooltip="Rescan config"
												disabled={isScanActive || pluginScanState === 'working'}
												onclick={(event) => {
													stopActionPropagation(event);
													void onRescanPluginConfigs();
												}}
											>
												<RefreshCw size={18} strokeWidth={1.9} aria-hidden="true" />
											</button>
										{/if}
									</div>
								</div>
							</div>
						{/each}
					</section>{/each}
			</div>
		</section>
	{:else if officialPlugins.length}
		<div class="plugin-header">
			<div>
				<p class="section-kicker">Package group</p>
				<h3>SideFx Packages</h3>
			</div>
		</div>
		<p class="detail-description">
			These package configs ship with Houdini or SideFX Labs and are grouped here to keep the map
			focused on user-installed plugins.
		</p>
		<div class="detail-meta">
			<span>SideFX</span>
			<span>{officialPlugins.length} package configs</span>
			<span>Install + site roots</span>
		</div>
		<div class="target-heading">
			<span>Included packages</span>
			<span>{officialPlugins.length}</span>
		</div>
		<div class="target-list">
			{#each officialPlugins as officialPlugin (officialPlugin.id)}
				{@const packageTargets = selectedTargets.filter(
					(target: ActivationTarget) => target.pluginId === officialPlugin.id
				)}
				{@const enabledTargets = packageTargets.filter(
					(target: ActivationTarget) => target.status === 'enabled'
				).length}
				<div class="target-item">
					<div>
						<strong>{officialPlugin.name}</strong>
						<small
							>{officialPlugin.packageFile} / {officialPlugin.origin} / {enabledTargets} enabled targets</small
						>
					</div>
					<span class="status-pill status-enabled">Official</span>
				</div>
			{/each}
		</div>
	{:else if install}
		<div class="install-detail-heading">
			<div>
				<h3>{install.label}</h3>
			</div>
			<div class="detail-heading-actions">
				<button
					type="button"
					class="node-action-button icon-action-button plugin-rescan-button"
					aria-busy={isInstallScanWorking}
					aria-label={`Rescan ${install.label}`}
					data-tooltip={`Rescan ${install.label}`}
					disabled={isScanActive}
					onclick={(event) => {
						stopActionPropagation(event);
						void onRescanInstall();
					}}
				>
					<RefreshCw size={18} strokeWidth={1.8} aria-hidden="true" />
				</button>
			</div>
		</div>
		<div class="install-facts">
			<div><span>Build {install.build}</span></div>
			<div><span>{userInstallTargets.length} Packages</span></div>
		</div>
		<div class="path-facts">
			{@render directoryRow('HFS', install.hfs)}{@render directoryRow(
				'User preferences',
				install.userPreferences
			)}
		</div>
		{#if hconfigDialogOpen}
			<HconfigDialog
				installs={activationInstalls}
				installLabel={install.label}
				rawOutput={dialogHconfigOutput?.raw ?? null}
				expandedOutput={dialogHconfigOutput?.expanded ?? null}
				capturedAt={dialogHconfigOutput?.capturedAt ?? null}
				showStaleWarning={!hconfigFreshForOpen}
				isWorking={hconfigState === 'working' ||
					hconfigStageScanState === 'working' ||
					isInstallScanWorking}
				onClose={closeHconfigDialog}
				onRefresh={() => void refreshHconfigFromInstallScan()}
			/>
		{/if}
		<div class="package-roots">
			<span>Scanned package roots</span>
			{#each install.packageRoots as root (root.path)}{@render directoryRow(
					root.origin + ' package root',
					root.path
				)}{/each}
		</div>
		{@const counts = hconfigCounts(
			install,
			dialogHconfigOutput?.installId === install.id &&
				hconfigStageScanState === 'idle' &&
				hconfigState === 'idle'
				? (dialogHconfigOutput.raw ?? undefined)
				: undefined,
			activationInstalls
		)}
		{@const warning = !!(counts.warnings || counts.errors)}
		{@const folder = directory(install.hconfig)}
		<section class="hconfig-summary" aria-label="hconfig scan">
			<div class="hconfig-main">
				<button
					type="button"
					class="path-fact-link"
					aria-label={'Show hconfig output for ' + install.label}
					onclick={openHconfigDialog}><span>hconfig</span><code>{install.hconfig}</code></button
				>
				<div class={['scan-result', { warning }]}>
					<button
						class="count-settings"
						type="button"
						title="Warning count settings"
						aria-label="Warning count settings"
						onclick={() => openSettingsDialog('Library')}><Settings size={15} /></button
					>
					{#if warning}<TriangleAlert size={14} />{:else}<CircleCheck size={14} />{/if}<span
						>{counts.warnings}
						{counts.warnings === 1 ? 'warning' : 'warnings'}, {counts.errors}
						{counts.errors === 1 ? 'error' : 'errors'}</span
					>
					<span class="folder-feedback" aria-live="polite"
						>{#if openingPath === install.hconfig}<LoaderCircle
								size={13}
								class="animate-spin motion-reduce:animate-none"
							/>Opening folder…{:else if copied === folder}Copied{:else if failed === folder}Copy
							failed{/if}</span
					>
				</div>
			</div>
			<div class="directory-actions">
				<button
					type="button"
					class="node-action-button icon-action-button"
					aria-label="Open hconfig folder"
					data-tooltip="Open folder"
					aria-busy={openingPath === install.hconfig}
					disabled={openingPath === install.hconfig}
					onclick={() => void openHconfigFolder(install.hconfig)}><FolderOpen size={17} /></button
				>
				<button
					type="button"
					class="node-action-button icon-action-button"
					aria-label="Copy hconfig folder"
					data-tooltip="Copy folder path"
					onclick={() => void copyPath(folder)}><Copy size={16} /></button
				>
			</div>
		</section>
		<div class="target-heading">
			<span>Plugin targets</span>
			<span>{userInstallTargets.length}</span>
		</div>
		<div class="target-list">
			{#each userInstallTargets as target (target.pluginId + target.packagePath)}
				{@const targetPlugin = activationPlugins.find(
					(item: PluginRecord) => item.id === target.pluginId
				)}
				{@const existingSourcePath = targetPlugin?.sources?.find(
					(source: PluginSource) => source.exists && target.sourcePaths?.includes(source.path)
				)?.path}
				<div
					class={[
						'target-item target-plugin-button',
						{
							'target-problem':
								hasTargetIssues(target) ||
								['missing', 'incompatible', 'warning'].includes(target.status)
						}
					]}
				>
					<button
						type="button"
						class={[
							'node-action-button',
							'toggle-action',
							'target-plugin-inline-toggle',
							target.status === 'enabled' ? 'is-enabled' : 'is-disabled',
							['warning', 'incompatible', 'missing'].includes(target.status)
								? 'is-config-error'
								: ''
						]}
						aria-label={`${target.status === 'enabled' ? 'Disable' : 'Enable'} ${targetPlugin?.name ?? target.pluginId} plugin for ${install.label}`}
						aria-busy={pending(target)}
						data-tooltip={`${target.status === 'enabled' ? 'Disable' : 'Enable'} plugin`}
						disabled={isScanActive ||
							pluginActionState === 'working' ||
							['warning', 'incompatible', 'missing'].includes(target.status)}
						onclick={(event) => {
							stopActionPropagation(event);
							void toggle(target, {
								action: 'set-enabled',
								...(target.packagePath ? { packagePath: target.packagePath } : {}),
								installId: install.id,
								pluginId: target.pluginId,
								enabled: target.status !== 'enabled'
							});
						}}
					>
						{#if pending(target)}<RefreshCw
								class="action-icon animate-spin motion-reduce:animate-none"
								size={18}
								aria-hidden="true"
							/>{:else if target.status === 'enabled'}
							<Check class="action-icon" size={18} strokeWidth={2.2} aria-hidden="true" />
						{:else}
							<Square class="action-icon" size={18} strokeWidth={2.2} aria-hidden="true" />
						{/if}
					</button>
					<button
						type="button"
						class="target-plugin-main"
						aria-label={`Select ${targetPlugin?.name ?? target.pluginId} plugin`}
						onclick={() => onSelectPlugin(target.pluginId)}
					>
						<div>
							<div class="target-summary">
								{#if hasTargetIssues(target) || ['missing', 'incompatible', 'warning'].includes(target.status)}<TriangleAlert
										aria-label="Needs review"
										size={16}
									/>{/if}<strong>{targetPlugin?.name}</strong>
								<span class="target-artifact-version">
									{target.artifactVersion ?? 'No artifact resolved'}
								</span>
							</div>
							<small class="target-config-file">{target.packageFile}</small>
						</div>
					</button>
					<div
						class="target-plugin-actions"
						aria-label={`${targetPlugin?.name ?? target.pluginId} target actions`}
					>
						<button
							type="button"
							class="node-action-button icon-action-button"
							aria-label={`Open config file ${target.packageFile} for ${install.label}`}
							data-tooltip="Open config file"
							disabled={isScanActive ||
								pluginActionState === 'working' ||
								!target.packagePath ||
								(target.status === 'missing' &&
									!target.stalePaths?.length &&
									!target.missingPaths?.length)}
							onclick={(event) => {
								stopActionPropagation(event);
								void onPluginAction({
									action: 'open-config',
									...(target.packagePath ? { packagePath: target.packagePath } : {}),
									installId: install.id,
									pluginId: target.pluginId
								});
							}}
						>
							<FileCog size={18} strokeWidth={1.8} aria-hidden="true" />
						</button>
						<button
							type="button"
							class="node-action-button icon-action-button"
							aria-label={`Open plugin folder ${targetPlugin?.name ?? target.pluginId} for ${install.label} at ${existingSourcePath ?? 'No configured path'}`}
							data-tooltip={existingSourcePath ? 'Open plugin folder' : 'Plugin folder unavailable'}
							disabled={isScanActive || pluginActionState === 'working' || !existingSourcePath}
							onclick={(event) => {
								stopActionPropagation(event);
								if (existingSourcePath) {
									void onPluginAction({
										action: 'open-source',
										sourcePath: existingSourcePath,
										pluginId: target.pluginId
									});
								}
							}}
						>
							<FolderHeart size={18} strokeWidth={1.8} aria-hidden="true" />
						</button>
					</div>
					<span class={['status-pill', `status-${target.status}`]}
						>{statusLabel(target.status)}</span
					>
				</div>
			{/each}
		</div>
		{@const officialTargets = installTargets.filter(isOfficialTarget)}
		{#if officialTargets.length}
			<details class="official-package-group">
				<summary>
					<span>Official Houdini packages</span>
					<span>{officialTargets.length} package configs</span>
				</summary>
				<div class="target-list">
					{#each officialTargets as target (target.pluginId + target.packagePath)}
						{@const targetPlugin = activationPlugins.find(
							(item: PluginRecord) => item.id === target.pluginId
						)}
						<button
							type="button"
							class="target-item target-plugin-button"
							onclick={() => onSelectPlugin(target.pluginId)}
						>
							<div>
								<strong>{targetPlugin?.name}</strong>
								<small>{target.packageFile} / {target.origin}</small>
							</div>
							<span class={['status-pill', `status-${target.status}`]}
								>{statusLabel(target.status)}</span
							>
						</button>
					{/each}
				</div>
			</details>
		{/if}
	{:else}
		<div class="detail-empty">
			<span class="empty-mark">+</span>
			<p>Select a node to inspect its targets.</p>
		</div>
	{/if}
</aside>

<style>
	.detail-panel {
		position: relative;
		z-index: 10;
		min-height: 0;
		overflow-y: auto;
		padding: 0 24px;
	}

	.detail-meta-item::after,
	.icon-action-button::after,
	.toggle-action::after,
	.target-builds span::after {
		display: none;
	}

	.detail-panel h3 {
		font-size: 27px;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: normal;
	}

	.plugin-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 12px;
	}

	.detail-heading-actions {
		display: flex;
		align-items: flex-start;
		gap: 6px;
	}

	.node-action-button.is-active {
		border-color: rgba(57, 155, 130, 0.7);
		background: rgba(57, 155, 130, 0.16);
		color: #8de0c5;
	}

	.detail-description {
		margin-bottom: 18px;
		color: var(--text-muted);
		font-size: 13px;
		line-height: 1.55;
	}

	.detail-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 18px;
	}

	.detail-meta span,
	.detail-meta a,
	.detail-meta button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 7px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font: inherit;
	}

	.detail-meta-link {
		transition:
			border-color 120ms ease,
			background-color 120ms ease,
			color 120ms ease;
		text-decoration: none;
	}

	.detail-meta-link:hover,
	.detail-meta-link:focus-visible {
		border-color: rgba(57, 155, 130, 0.7);
		background: rgba(57, 155, 130, 0.08);
		color: #55c4a5;
		outline: none;
	}

	.detail-meta .detail-meta-item {
		position: relative;
		width: 36px;
		height: 36px;
		justify-content: center;
		padding: 6px;
		color: #399b82;
		line-height: 1;
	}

	.detail-meta .plugin-rescan-button {
		color: var(--text-muted);
	}

	.plugin-rescan-button :global(svg) {
		color: inherit;
	}

	.detail-meta .version-control-meta {
		width: auto;
		min-width: 36px;
	}

	.detail-meta-item::after {
		content: attr(data-tooltip);
		position: absolute;
		top: calc(100% + 7px);
		left: 0;
		z-index: 10;
		padding: 7px 9px;
		border: 1px solid rgba(211, 232, 225, 0.18);
		border-radius: 4px;
		background: #17221f;
		box-shadow: 0 8px 18px rgba(0, 0, 0, 0.22);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 400;
		line-height: 1.35;
		pointer-events: none;
		white-space: nowrap;
		opacity: 0;
		transform: translateY(-3px);
		transition:
			opacity 120ms ease,
			transform 120ms ease;
	}

	.detail-meta-item:hover::after {
		opacity: 1;
		transform: translateY(0);
	}

	.detail-meta-item.is-negative {
		border-color: rgba(223, 109, 88, 0.4);
		color: #df6d58;
	}

	.detail-meta-icon {
		flex: 0 0 auto;
	}

	.detail-meta-version {
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 14px;
		font-weight: 600;
		line-height: 1;
	}

	.detail-meta-version-box {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 6px;
		border: 1px solid rgba(57, 155, 130, 0.3);
		border-radius: 4px;
		background: rgba(57, 155, 130, 0.08);
	}

	.detail-meta-branch {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		line-height: 1;
	}

	.panel-section {
		margin-bottom: 18px;
		padding: 14px;
		border: 1px solid rgba(211, 232, 225, 0.1);
		border-radius: 7px;
		background: rgba(255, 255, 255, 0.025);
	}

	.panel-section-heading {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		margin-bottom: 10px;
	}

	.panel-section-heading h4,
	.panel-section-heading p {
		margin: 0;
	}

	.panel-section-heading h4 {
		color: var(--text);
		font-size: 14px;
		font-weight: 600;
		letter-spacing: 0;
		text-transform: none;
	}

	.panel-section-heading p {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		line-height: 1.4;
	}

	.panel-section-count {
		min-width: 28px;
		color: #399b82;
		font-size: 20px;
		font-weight: 600;
		line-height: 1;
		text-align: left;
	}

	.target-section-heading-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.source-list .target-list,
	.target-section .target-list {
		margin: 0 -14px -14px;
		padding: 0 14px;
	}

	.source-list .target-item:first-child,
	.target-section .target-item:first-child {
		border-top-color: rgba(211, 232, 225, 0.18);
	}

	.plugin-actions {
		display: flex;
		flex-direction: column;
		margin-bottom: 18px;
	}

	.node-action-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.node-action-button {
		min-width: 0;
		padding: 7px 8px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: var(--surface-raised);
		color: var(--text-muted);
		cursor: pointer;
		font-size: 12px;
		font-weight: 600;
		line-height: 1.25;
	}

	.node-action-button:hover,
	.node-action-button:focus-visible {
		border-color: #399b82;
		color: var(--text);
		outline: none;
	}

	.icon-action-button {
		position: relative;
	}

	.icon-action-button::after {
		content: attr(data-tooltip);
		position: absolute;
		top: calc(100% + 6px);
		left: 50%;
		z-index: 5;
		padding: 6px 8px;
		border: 1px solid rgba(211, 232, 225, 0.18);
		border-radius: 4px;
		background: #17221f;
		box-shadow: 0 8px 18px rgba(0, 0, 0, 0.22);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 400;
		line-height: 1.35;
		pointer-events: none;
		white-space: nowrap;
		opacity: 0;
		transform: translate(-50%, -3px);
		transition:
			opacity 120ms ease,
			transform 120ms ease;
	}

	.icon-action-button:hover::after,
	.icon-action-button:focus-visible::after {
		opacity: 1;
		transform: translate(-50%, 0);
	}

	.toggle-action {
		position: relative;
		display: inline-flex;
		width: 34px;
		min-height: 34px;
		align-self: stretch;
		align-items: center;
		justify-content: center;
		padding: 0;
	}

	.toggle-action::after {
		content: attr(data-tooltip);
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		z-index: 5;
		padding: 6px 8px;
		border: 1px solid rgba(211, 232, 225, 0.18);
		border-radius: 4px;
		background: #17221f;
		box-shadow: 0 8px 18px rgba(0, 0, 0, 0.22);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 400;
		line-height: 1.35;
		pointer-events: none;
		white-space: nowrap;
		opacity: 0;
		transform: translateY(-3px);
		transition:
			opacity 120ms ease,
			transform 120ms ease;
	}

	.toggle-action:hover::after,
	.toggle-action:focus-visible::after {
		opacity: 1;
		transform: translateY(0);
	}

	.toggle-action.is-enabled {
		border-color: rgba(57, 155, 130, 0.5);
		background: rgba(57, 155, 130, 0.12);
		color: #55c4a5;
	}

	.toggle-action.is-disabled {
		border-color: rgba(173, 119, 105, 0.5);
		background: rgba(173, 119, 105, 0.12);
		color: #d49b8b;
	}

	.toggle-action.is-enabled:hover,
	.toggle-action.is-enabled:focus-visible {
		border-color: #55c4a5;
		background: rgba(57, 155, 130, 0.22);
	}

	.toggle-action.is-disabled:hover,
	.toggle-action.is-disabled:focus-visible {
		border-color: #d49b8b;
		background: rgba(173, 119, 105, 0.22);
	}

	.node-action-button.danger {
		border-color: rgba(223, 109, 88, 0.42);
		color: #df6d58;
	}

	.node-action-button:disabled {
		cursor: default;
		opacity: 0.55;
	}

	:global(.configure-opening-icon) {
		animation: configure-gear-spin 0.8s linear infinite;
		transform-box: fill-box;
		transform-origin: center;
	}

	@keyframes configure-gear-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.issue-refresh-button {
		border-color: rgba(211, 155, 56, 0.55);
		background: rgba(211, 155, 56, 0.1);
		color: #d39b38;
	}

	.issue-refresh-button:hover:not(:disabled),
	.issue-refresh-button:focus-visible:not(:disabled) {
		border-color: #d39b38;
		background: rgba(211, 155, 56, 0.2);
		color: #f0bd55;
	}

	.icon-action-button {
		display: inline-flex;
		width: 34px;
		height: 34px;
		align-items: center;
		justify-content: center;
		padding: 0;
		flex: 0 0 34px;
	}

	.remote-source-block {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px 16px;
		padding-top: 2px;
	}

	.remote-source-heading {
		align-items: flex-start;
		flex-direction: column;
	}

	.remote-source-actions {
		display: flex;
		min-width: 0;
		align-items: center;
		justify-content: flex-start;
		gap: 6px;
		white-space: nowrap;
	}

	.remote-source-actions .source-button,
	.remote-source-actions .sync-button {
		white-space: nowrap;
	}

	.remote-source-block .git-sync-message {
		grid-column: 1 / -1;
		margin: 0;
	}

	.source-button,
	.sync-button,
	.install-button,
	.cancel-button {
		align-self: flex-start;
		padding: 7px 10px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--surface-raised);
		color: var(--text);
		cursor: pointer;
		font-size: 12px;
		font-weight: 600;
		text-decoration: none;
	}

	.install-button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border-color: rgba(57, 155, 130, 0.5);
		background: rgba(57, 155, 130, 0.1);
		color: #8de0c5;
	}

	.new-version-note {
		display: inline-flex;
		height: 38px;
		align-items: center;
		box-sizing: border-box;
		gap: 5px;
		padding: 0 8px;
		border: 1px solid rgba(211, 155, 56, 0.4);
		border-radius: 4px;
		background: rgba(211, 155, 56, 0.09);
		color: #d39b38;
		font-size: 14px;
		line-height: 1;
	}

	.source-button:hover,
	.source-button:focus-visible,
	.sync-button:hover,
	.sync-button:focus-visible,
	.install-button:hover,
	.install-button:focus-visible,
	.cancel-button:hover,
	.cancel-button:focus-visible {
		border-color: #399b82;
		outline: none;
	}

	.install-button:disabled,
	.sync-button:disabled {
		cursor: wait;
		opacity: 0.55;
	}

	.git-sync-message,
	.install-message {
		margin: 0;
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		line-height: 1.45;
	}

	.git-sync-message.is-success,
	.install-message.is-success {
		color: #399b82;
	}

	.git-sync-message.is-error,
	.install-message.is-error {
		color: #df6d58;
	}

	.target-heading {
		display: flex;
		justify-content: space-between;
		margin-bottom: 12px;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		letter-spacing: 0.07em;
		text-transform: uppercase;
	}

	.target-list {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.official-package-group {
		margin-top: 12px;
		border-top: 1px solid var(--line);
	}

	.official-package-group summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 0;
		color: var(--text-muted);
		cursor: pointer;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		list-style: none;
	}

	.official-package-group summary::-webkit-details-marker {
		display: none;
	}

	.official-package-group summary::before {
		content: '+';
		margin-right: 6px;
		color: var(--text-dim);
	}

	.official-package-group[open] summary::before {
		content: '-';
	}

	.official-package-group summary span:first-child {
		margin-right: auto;
	}

	.official-package-group summary:hover,
	.official-package-group summary:focus-visible {
		color: var(--text);
		outline: none;
	}

	.target-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 0;
		border-top: 1px solid var(--line);
	}

	.target-plugin-button {
		width: 100%;
		border-right: 0;
		border-bottom: 0;
		border-left: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
	}

	.target-plugin-main {
		display: flex;
		min-width: 0;
		flex: 1 1 auto;
		align-items: center;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.target-plugin-main:hover,
	.target-plugin-main:focus-visible,
	.target-plugin-actions .node-action-button:hover,
	.target-plugin-actions .node-action-button:focus-visible {
		background: rgba(77, 167, 161, 0.08);
		outline: none;
	}

	.target-plugin-actions {
		display: flex;
		flex: 0 0 auto;
		align-items: center;
		gap: 6px;
	}

	.series-card {
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		margin-bottom: 0.7rem;
	}
	.series-card h5 {
		display: flex;
		justify-content: space-between;
		padding: 0.65rem 0.8rem;
		font-weight: 650;
		background: var(--surface-raised);
		border-radius: 8px 8px 0 0;
	}
	.series-card h5 span {
		color: var(--text-muted);
		font-size: 0.8rem;
	}
	.series-card .target-item {
		padding: 0.34rem 0.6rem;
	}
	.target-install-label strong {
		overflow-wrap: anywhere;
	}
	.target-item.target-problem,
	.target-section
		.target-item:is(.target-item-warning, .target-item-missing, .target-item-incompatible) {
		background: color-mix(in srgb, var(--hpm-warning-text) 14%, var(--surface));

		padding-inline: 0.65rem;
	}
	.target-item.target-problem .target-summary,
	.target-item.target-problem .target-summary strong,
	.target-item.target-problem .target-config-file,
	.target-section
		.target-item:is(.target-item-warning, .target-item-missing, .target-item-incompatible)
		strong {
		color: #ffda91;
	}
	.target-item.target-problem .toggle-action.is-config-error {
		opacity: 1;
		color: #ffda91;
		border-color: var(--hpm-warning-text);
	}
	.target-item-actions {
		align-items: flex-start;
		flex-direction: column;
	}

	.source-item {
		align-items: center;
		flex-direction: row;
		justify-content: flex-start;
		gap: 10px;
	}

	.missing-source {
		font-size: 0.8rem;
		color: var(--hpm-warning-text);
	}
	.source-options {
		font-size: 0.8rem;
		margin-top: 0.45rem;
	}
	.source-options summary {
		cursor: pointer;
		color: var(--text-muted);
		width: fit-content;
	}
	.source-options summary:hover {
		color: var(--accent-orange);
	}
	.source-options summary:focus-visible {
		outline: 2px solid var(--accent-orange);
	}
	.source-actions {
		display: flex;
		gap: 0.35rem;
		flex-wrap: wrap;
		margin-top: 0.5rem;
	}
	.source-actions button {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		border-radius: 5px;
		padding: 0.35rem 0.5rem;
		font-size: 0.78rem;
		color: var(--text-muted);
		background: transparent;
		border: 1px solid var(--line);
		cursor: pointer;
		transition:
			background 140ms,
			border-color 140ms,
			color 140ms;
	}
	.source-actions button:hover:not(:disabled) {
		color: var(--text);
		border-color: var(--accent-orange);
		background: color-mix(in srgb, var(--accent-orange) 14%, transparent);
	}
	.source-actions button:active:not(:disabled) {
		background: color-mix(in srgb, var(--accent-orange) 28%, transparent);
	}
	.source-actions button:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
	.source-actions button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.source-item > div:last-child {
		min-width: 0;
	}

	.source-version-label {
		display: flex;
		align-items: center;
		gap: 5px;
	}

	.source-version-label :global(svg) {
		flex: 0 0 auto;
	}

	.source-target-versions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
		margin-top: 7px;
	}

	.source-target-versions > span {
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		text-transform: uppercase;
	}

	.source-version-button:not([data-load='Loaded']) {
		color: var(--text-muted);
		border-color: var(--line);
		background: transparent;
	}
	.source-version-button[data-load='Loaded'] {
		color: var(--hpm-success-text, #51c7a1);
	}
	.source-version-button {
		white-space: normal;
		overflow-wrap: anywhere;
		text-align: left;
		padding: 3px 7px;
		border: 1px solid rgba(57, 155, 130, 0.45);
		border-radius: 3px;
		background: rgba(57, 155, 130, 0.09);
		color: #9ed7c7;
		font-size: 12px;
		line-height: 1.2;
		cursor: pointer;
	}

	.source-version-button:hover:not(:disabled),
	.source-version-button:focus-visible:not(:disabled) {
		border-color: #55b79d;
		background: rgba(57, 155, 130, 0.18);
		color: var(--text);
		outline: none;
	}

	.source-version-button:disabled {
		cursor: wait;
		opacity: 0.5;
	}

	.target-section .target-item-actions {
		display: flex;
		flex-flow: row wrap;
		align-items: center;
		justify-content: flex-start;
		gap: 5px;
	}
	.target-install-label {
		order: -1;
		flex: 1 1 17rem;
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		min-width: 0;
		gap: 4px 7px;
	}
	.series-card .target-install-label strong {
		font-size: 13px;
		line-height: 1.2;
	}
	.series-card .target-install-label small {
		margin: 0;
	}
	.file-actions,
	.target-section .node-action-row,
	.target-section .target-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
	}
	.target-section .target-primary-actions {
		min-width: 0;
		max-width: 100%;
	}
	.target-section .node-action-button {
		height: 29px;
		min-height: 29px;
		width: 29px;
		flex: 0 0 29px;
	}
	.target-section .node-action-button :global(svg) {
		width: 17px;
		height: 17px;
	}
	.target-plugin-version {
		display: inline-flex;
		position: relative;
		align-items: center;
		gap: 5px;
		max-width: 100%;
		overflow-wrap: anywhere;
		padding: 2px 5px;
		border: 1px solid rgba(211, 155, 56, 0.4);
		border-radius: 4px;
		background: rgba(211, 155, 56, 0.09);
		color: #e2b95f;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 600;
		line-height: 1;
	}

	.target-plugin-version-link {
		text-decoration: none;
		cursor: pointer;
	}

	.target-plugin-version-link:hover,
	.target-plugin-version-link:focus-visible {
		border-color: rgba(226, 185, 95, 0.75);
		background: rgba(211, 155, 56, 0.16);
		color: #f1cf7e;
		outline: none;
	}

	.target-plugin-version::after {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 5;
		padding: 6px 8px;
		border: 1px solid rgba(211, 232, 225, 0.18);
		border-radius: 4px;
		background: #17221f;
		box-shadow: 0 8px 18px rgba(0, 0, 0, 0.22);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 400;
		line-height: 1.35;
		pointer-events: none;
		white-space: nowrap;
		opacity: 0;
		transform: translateY(-3px);
		transition:
			opacity 120ms ease,
			transform 120ms ease;
	}

	.target-plugin-version:hover::after,
	.target-plugin-version:focus-visible::after {
		opacity: 1;
		transform: translateY(0);
	}

	.target-actions {
		display: flex;
		flex: 0 0 auto;
		width: auto;
		align-items: flex-start;
		margin-left: 0;
		gap: 10px;
	}

	.target-actions .node-action-row {
		flex: 1;
	}

	.toggle-action.is-config-error {
		border-color: var(--line);
		background: rgba(135, 148, 143, 0.1);
		color: var(--text-dim);
	}

	.issue-config-button {
		border-color: rgba(211, 155, 56, 0.55);
		background: rgba(211, 155, 56, 0.1);
		color: #d39b38;
	}

	.issue-config-button:hover:not(:disabled),
	.issue-config-button:focus-visible:not(:disabled) {
		border-color: #d39b38;
		background: rgba(211, 155, 56, 0.2);
	}

	.target-item strong,
	.target-item small {
		display: block;
	}

	.target-summary {
		display: flex;
		min-width: 0;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}

	.target-summary strong {
		display: inline;
	}

	.target-artifact-version {
		display: inline-flex;
		align-items: center;
		padding: 3px 6px;
		border: 1px solid rgba(211, 155, 56, 0.4);
		border-radius: 4px;
		background: rgba(211, 155, 56, 0.09);
		color: #e2b95f;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 600;
		line-height: 1;
	}

	.target-item strong {
		font-size: 16px;
		font-weight: 600;
	}

	.target-item small {
		margin-top: 4px;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
	}

	.target-plugin-location {
		max-width: min(42vw, 420px);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.target-config-file {
		max-width: min(42vw, 420px);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.target-builds {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.target-builds span {
		position: relative;
		padding: 2px 5px;
		border: 1px solid rgba(211, 232, 225, 0.18);
		border-radius: 999px;
		background: rgba(211, 232, 225, 0.08);
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 600;
		line-height: 1;
	}

	.target-builds span::after {
		content: attr(data-tooltip);
		position: absolute;
		top: calc(100% + 6px);
		left: 50%;
		z-index: 5;
		padding: 6px 8px;
		border: 1px solid rgba(211, 232, 225, 0.18);
		border-radius: 4px;
		background: #17221f;
		box-shadow: 0 8px 18px rgba(0, 0, 0, 0.22);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 400;
		line-height: 1.35;
		pointer-events: none;
		white-space: nowrap;
		opacity: 0;
		transform: translate(-50%, -3px);
		transition:
			opacity 120ms ease,
			transform 120ms ease;
	}

	.target-builds span:hover::after,
	.target-builds span:focus-visible::after {
		opacity: 1;
		transform: translate(-50%, 0);
	}

	.status-pill {
		padding: 5px 7px;
		border-radius: 4px;
		background: rgba(57, 155, 130, 0.16);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
	}

	.status-pill.status-disabled,
	.status-pill.status-missing {
		background: rgba(173, 119, 105, 0.18);
	}

	.status-pill.status-warning {
		background: rgba(211, 155, 56, 0.18);
	}

	.status-pill.status-incompatible {
		background: rgba(223, 109, 88, 0.18);
	}

	.install-facts {
		display: flex;
		gap: 8px;
		margin: 8px 0;
	}

	.install-detail-heading {
		position: sticky;
		top: 0;
		z-index: 3;
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 14px 0 10px;
		background: var(--surface);
	}

	.install-detail-heading h3 {
		margin-bottom: 0;
	}

	.install-facts div {
		padding: 6px 10px;
		border: 1px solid var(--line);
		border-radius: 5px;
	}

	.install-facts span,
	.install-facts strong {
		display: block;
	}

	.path-facts {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-bottom: 28px;
	}

	.directory-row {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 0.6rem;
		padding-bottom: 0.45rem;
		border-bottom: 1px solid var(--line);
	}
	.path-fact {
		display: grid;
		gap: 0.15rem;
		background: none;
		border: 0;
		text-align: left;
		cursor: copy;
		padding: 0.2rem;
		min-width: 0;
	}
	.directory-row button:focus-visible {
		outline: 2px solid var(--accent-orange);
	}
	.directory-row button:hover,
	.path-fact:hover code {
		color: var(--text);
		background: var(--hpm-hover-bg-strong);
	}
	.hconfig-main {
		position: relative;
		min-width: 0;
		padding: 0.65rem;
	}
	.path-fact-link::before {
		content: '';
		position: absolute;
		inset: 0;
	}
	.hconfig-main:has(.path-fact-link:hover) {
		background: var(--hpm-hover-bg-strong);
	}
	.count-settings {
		position: relative;
		display: grid;
		place-items: center;
		color: var(--text-muted);
		padding: 0.2rem;
		cursor: pointer;
		background: none;
		border: 0;
		border-radius: 4px;
	}
	.folder-feedback {
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--text);
		font-size: 0.7rem;
	}
	.directory-actions {
		display: grid;
		grid-template-rows: 1fr 1fr;
	}
	.hconfig-summary {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 2.65rem;
		margin-bottom: 1.2rem;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
	}
	.hconfig-summary .icon-action-button {
		width: 100%;
		height: 100%;
		display: grid;
		place-items: center;
		border: 0;
		border-left: 1px solid var(--line-strong);
		border-radius: 0;
	}
	.directory-actions button:first-child {
		border-radius: 0 6px 0 0;
		border-bottom: 1px solid var(--line-strong);
	}
	.directory-actions button:last-child {
		border-radius: 0 0 6px 0;
	}
	.hconfig-summary button:hover:not(:disabled) {
		background: var(--hpm-hover-bg-strong);
	}
	.hconfig-summary button:focus-visible {
		outline: 2px solid var(--accent-orange);
	}
	.plugin-rescan-button[aria-busy='true'] :global(svg),
	.issue-refresh-button[aria-busy='true'] :global(svg) {
		animation: scan-spin 1s linear infinite;
	}
	@keyframes scan-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.plugin-rescan-button[aria-busy='true'] :global(svg),
		.issue-refresh-button[aria-busy='true'] :global(svg) {
			animation: none;
		}
	}
	.path-fact-link {
		display: flex;
		min-width: 0;
		flex: 1;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.path-facts span,
	.path-facts code,
	.hconfig-summary code {
		font-family: 'Cascadia Code', 'Courier New', monospace;
	}

	.path-facts span {
		color: var(--text-dim);
		font-size: 12px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.path-facts code,
	.hconfig-summary code {
		overflow-wrap: anywhere;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.4;
	}

	.package-roots {
		display: flex;
		flex-direction: column;
		gap: 5px;
		margin: -18px 0 24px;
	}

	.package-roots > span {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.scan-result {
		flex-wrap: wrap;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin-top: 0.25rem;
		font-size: 0.8rem;
		color: var(--hpm-success-text, #51c7a1);
	}
	.scan-result.warning {
		color: #facc15;
	}
	.install-facts span {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		text-transform: uppercase;
	}

	.install-facts strong {
		font-size: 12px;
	}

	.detail-empty {
		display: flex;
		min-height: 280px;
		align-items: center;
		justify-content: center;
		flex-direction: column;
		gap: 12px;
		color: var(--text-muted);
		text-align: center;
	}

	.detail-empty p {
		max-width: 170px;
		margin: 0;
		font-size: 12px;
		line-height: 1.5;
	}

	.empty-mark {
		display: grid;
		width: 36px;
		height: 36px;
		place-items: center;
		border: 1px dashed var(--line-strong);
		border-radius: 50%;
		color: var(--text-muted);
		font-size: 20px;
	}

	.node-author {
		display: block;
		width: 100%;
		margin: 0;
		color: #c4d2cd;
		font-size: 12px;
		line-height: 1.2;
	}

	@media (max-width: 1100px) {
		.detail-panel {
			min-height: 0;
			padding: 24px 4px 4px;
			overflow-y: auto;
			border-top: 1px solid rgba(38, 53, 55, 0.1);
			border-left: 0;
		}

		.detail-empty {
			min-height: 160px;
		}
	}

	@media (max-width: 760px) {
		.detail-panel h3 {
			font-size: 24px;
		}
	}
</style>
