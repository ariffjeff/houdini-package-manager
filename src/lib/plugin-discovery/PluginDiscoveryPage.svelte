<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { Download, FolderHeart, Pencil, Search, X } from '@lucide/svelte';
	import type { ActivationTarget, PluginRecord } from '#lib/activation-map/types.ts';
	import type { HoudiniInstall } from '#lib/houdini/types.ts';
	import {
		readLibraryDiscoveryCache,
		setLibraryDiscoveryCache
	} from '#lib/library-state.svelte.ts';
	import {
		fetchHoudiniDiscovery,
		fetchHoudiniDiscoverySnapshot,
		runHoudiniPluginAction
	} from '#lib/houdini/client.ts';
	import type {
		InstallDialogOptions,
		InstallDialogPlugin,
		InstallDialogSelection,
		InstallVersionOption
	} from '#lib/plugin-install/types.ts';
	import { sortAndMarkLatestVersionOptions } from '#lib/activation-map/plugin-detail.ts';
	import {
		runPluginInstall,
		type InstallWorkflowCallbacks
	} from '#lib/plugin-install/install-workflow.ts';
	import { startInstallJob } from '#lib/plugin-install/install-jobs.svelte.ts';
	import PluginDiscoverySection from './PluginDiscoverySection.svelte';
	import {
		cancelDiscoveryInstall,
		clearConfigureDraft,
		pluginDiscoveryState,
		persistInstallQueue,
		persistConfigureDraft,
		setDiscoveryInstallController
	} from './discovery-state.svelte';
	import type { ConfigureDialogPersistedState, PluginDiscoveryCandidate } from './types';

	let { mode = 'discover' }: { mode?: 'discover' | 'install' | 'configure' } = $props();

	let installs = $state<HoudiniInstall[]>([]);
	let plugins = $state<PluginRecord[]>([]);
	let targets = $state<ActivationTarget[]>([]);
	let loadingState = $state<'loading' | 'ready' | 'error'>('loading');
	let loadingError = $state('');

	let installPlugin = $derived.by<InstallDialogPlugin | undefined>(() => {
		const candidate = pluginDiscoveryState.installCandidate;
		if (!candidate) return undefined;

		const installedPlugin =
			candidate.mode === 'edit'
				? plugins.find((plugin) => plugin.id === candidate.editContext?.pluginId)
				: plugins.find((plugin) =>
						sameRepositoryUrl(plugin.repositoryUrl, candidate.repositoryUrl)
					);
		return {
			id: installedPlugin?.id ?? candidate.id,
			name: candidate.name,
			repositoryUrl: candidate.repositoryUrl,
			packageFile: candidate.packageFile,
			packageFiles: candidate.packageFiles,
			manifestPreflight: candidate.manifestPreflight,
			provenanceSource: candidate.source,
			pinnedCommit: candidate.pinnedCommit,
			manifestBlobSha: candidate.manifestBlobSha
		};
	});
	let installVersionOptions = $derived.by<InstallVersionOption[]>(() => {
		const candidate = pluginDiscoveryState.installCandidate;
		if (!candidate) return [];

		return sortAndMarkLatestVersionOptions(candidate.versions);
	});
	let hpmPluginDestination = $derived.by(() => {
		if (!pluginDiscoveryState.installCandidate) return '';
		const userPreferences = installs[0]?.userPreferences;
		const pluginSlug = pluginDiscoveryState.installCandidate.repository
			.toLowerCase()
			.replace(/[^a-z0-9._-]+/g, '-');
		if (!userPreferences || !pluginSlug) return '';

		const separator = userPreferences.includes('\\') ? '\\' : '/';
		const documentsPath = userPreferences.replace(/[\\/]houdini[^\\/]*$/i, '');
		return `${documentsPath}${separator}HPM${separator}plugins${separator}${pluginSlug}`;
	});

	onMount(() => {
		void loadInstalls().then(() => {
			if (mode === 'configure') void stageConfigureEditFromQuery();
		});
	});

	async function loadInstalls() {
		loadingState = 'loading';
		loadingError = '';
		try {
			const cached = mode === 'discover' ? readLibraryDiscoveryCache() : null;
			const snapshot = cached ?? (await fetchHoudiniDiscoverySnapshot());
			const response = snapshot ?? (await fetchHoudiniDiscovery());
			setDiscoveryState(response.installs, response.plugins, response.targets);
			loadingState = 'ready';
		} catch (error) {
			loadingState = 'error';
			loadingError = error instanceof Error ? error.message : String(error);
		}
	}

	function setDiscoveryState(
		nextInstalls: HoudiniInstall[],
		nextPlugins: PluginRecord[],
		nextTargets: ActivationTarget[]
	) {
		installs = nextInstalls;
		plugins = nextPlugins;
		targets = nextTargets;
	}

	async function stageConfigureEditFromQuery() {
		const pluginId = page.url.searchParams.get('pluginId')?.trim() ?? '';
		const installId = page.url.searchParams.get('installId')?.trim() ?? '';
		const packageFile = page.url.searchParams.get('packageFile')?.trim() ?? '';
		if (!pluginId || !installId || !packageFile) return;

		const plugin = plugins.find((candidate) => candidate.id === pluginId);
		const install = installs.find((candidate) => candidate.id === installId);
		const target = targets.find(
			(candidate) =>
				candidate.pluginId === pluginId &&
				candidate.installId === installId &&
				candidate.packageFile === packageFile
		);
		if (!plugin || !install || !target) {
			loadingState = 'error';
			loadingError = 'The requested Houdini package config could not be found.';
			return;
		}

		loadingState = 'loading';
		try {
			const result = await runHoudiniPluginAction({
				action: 'get-config',
				pluginId,
				installId
			});
			const config = result.config ?? {};
			const manifestText = JSON.stringify(config, null, 2);
			const currentVersion = target.artifactVersion ?? plugin.version ?? '';
			const versionValues = [currentVersion, ...(plugin.availableVersions ?? [])].filter(
				(version, index, allVersions) => Boolean(version) && allVersions.indexOf(version) === index
			);
			const ownerRepository = plugin.repositoryUrl?.match(
				/github\.com[/:]([^/]+)\/([^/#]+)(?:\.git)?(?:\/|$)/i
			);
			const normalizedSourcePaths = (target.sourcePaths ?? []).map((sourcePath) =>
				sourcePath.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
			);
			const normalizedPayloadPath = target.payloadPath
				?.trim()
				.replace(/\\/g, '/')
				.replace(/\/+$/, '')
				.toLowerCase();
			const existingSourcePath =
				normalizedSourcePaths.length > 0 &&
				(plugin.sources ?? []).some(
					(source) =>
						source.exists &&
						(normalizedSourcePaths.includes(
							source.path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
						) ||
							(normalizedPayloadPath &&
								normalizedPayloadPath ===
									source.path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()))
				);
			const missingConfiguredSource =
				target.status === 'missing' ||
				Boolean(target.missingPaths?.length) ||
				normalizedSourcePaths.length === 0 ||
				(normalizedSourcePaths.length > 0 && !existingSourcePath);
			const candidate: PluginDiscoveryCandidate = {
				id: plugin.id,
				source: 'github',
				mode: missingConfiguredSource ? 'install' : 'edit',
				editContext: {
					pluginId,
					installId,
					packageFile,
					currentVersion
				},
				name: plugin.name,
				description: plugin.description,
				author: plugin.author ?? '',
				license: plugin.license,
				repositoryUrl: plugin.repositoryUrl ?? '',
				owner: ownerRepository?.[1] ?? '',
				repository: ownerRepository?.[2] ?? plugin.name,
				defaultBranch: 'main',
				versions: sortAndMarkLatestVersionOptions(
					versionValues.map((value) => ({
						value,
						kind: /^[0-9a-f]{7,40}$/i.test(value) ? ('commit' as const) : ('tag' as const),
						isLatest: false,
						isInstalled: value === currentVersion
					}))
				),
				packageFile,
				packageFiles: [packageFile],
				manifestPreflight: {
					[packageFile]: {
						content: manifestText,
						recognized: true,
						fatal: false,
						issues: []
					}
				},
				manifestSource: 'repository',
				warnings: [],
				tags: [...(plugin.tags ?? [])]
			};

			const key = installKey(candidate);
			const existingIndex = pluginDiscoveryState.installQueue.findIndex(
				(queuedCandidate) => installKey(queuedCandidate) === key
			);
			clearConfigureDraft(key);
			const persistedCandidate = { ...candidate, configureState: undefined };
			if (existingIndex === -1) {
				pluginDiscoveryState.installQueue = [
					...pluginDiscoveryState.installQueue,
					persistedCandidate
				];
			} else {
				pluginDiscoveryState.installQueue = pluginDiscoveryState.installQueue.map(
					(queuedCandidate, index) =>
						index === existingIndex ? persistedCandidate : queuedCandidate
				);
			}
			pluginDiscoveryState.activeInstallKey = key;
			pluginDiscoveryState.installCandidate = persistedCandidate;
			pluginDiscoveryState.installDialogOpen = true;
			pluginDiscoveryState.installState = 'idle';
			pluginDiscoveryState.installMessage = '';
			persistInstallQueue();
			loadingState = 'ready';
		} catch (error) {
			loadingState = 'error';
			loadingError = error instanceof Error ? error.message : String(error);
		}
	}

	function sameRepositoryUrl(left: string | null | undefined, right: string | null | undefined) {
		if (!left || !right) return false;
		return left.trim().toLowerCase() === right.trim().toLowerCase();
	}

	function installKey(candidate: PluginDiscoveryCandidate): string {
		if (candidate.mode === 'edit' && candidate.editContext) {
			return `edit:${candidate.editContext.pluginId}::${candidate.editContext.installId}::${candidate.editContext.packageFile}`;
		}
		return `${candidate.repositoryUrl}::${candidate.packageFile}`;
	}

	function openInstallDialog(candidate: PluginDiscoveryCandidate) {
		if (!installs.length) return;
		const key = installKey(candidate);
		const existingIndex = pluginDiscoveryState.installQueue.findIndex(
			(queuedCandidate) => installKey(queuedCandidate) === key
		);
		clearConfigureDraft(key);
		const persistedCandidate =
			candidate.mode === 'edit' ? { ...candidate, configureState: undefined } : candidate;
		const wasAlreadyStaged = existingIndex !== -1;
		if (existingIndex === -1) {
			pluginDiscoveryState.installQueue = [
				...pluginDiscoveryState.installQueue,
				persistedCandidate
			];
		} else {
			pluginDiscoveryState.installQueue = pluginDiscoveryState.installQueue.map(
				(queuedCandidate, index) => (index === existingIndex ? persistedCandidate : queuedCandidate)
			);
		}
		pluginDiscoveryState.activeInstallKey = key;
		pluginDiscoveryState.installCandidate = persistedCandidate;
		persistInstallQueue();
		pluginDiscoveryState.installState = 'idle';
		pluginDiscoveryState.installMessage = '';
		pluginDiscoveryState.installDialogOpen = true;
		if (mode === 'discover' && wasAlreadyStaged) void goto(resolve('configure'));
	}

	function selectInstallCandidate(candidate: PluginDiscoveryCandidate) {
		if (pluginDiscoveryState.installState === 'working') return;
		pluginDiscoveryState.activeInstallKey = installKey(candidate);
		pluginDiscoveryState.installCandidate = candidate;
		pluginDiscoveryState.installState = 'idle';
		pluginDiscoveryState.installMessage = '';
		persistInstallQueue();
	}

	function persistConfigureState(state: ConfigureDialogPersistedState) {
		const candidate = pluginDiscoveryState.installCandidate;
		if (!candidate) return;
		const key = installKey(candidate);
		persistConfigureDraft(key, state);
		if (
			candidate.configureState &&
			JSON.stringify(candidate.configureState) === JSON.stringify(state)
		) {
			return;
		}
		const updatedCandidate = { ...candidate, configureState: state };
		pluginDiscoveryState.installCandidate = updatedCandidate;
		pluginDiscoveryState.installQueue = pluginDiscoveryState.installQueue.map((queuedCandidate) =>
			installKey(queuedCandidate) === key ? updatedCandidate : queuedCandidate
		);
		persistInstallQueue();
	}

	function changeInstallCandidateMode(nextMode: 'install' | 'edit') {
		const candidate = pluginDiscoveryState.installCandidate;
		if (!candidate) return;
		if (candidate.mode === nextMode) return;

		const updatedCandidate: PluginDiscoveryCandidate = {
			...candidate,
			mode: nextMode
		};
		const previousKey = installKey(candidate);
		const nextKey = installKey(updatedCandidate);
		pluginDiscoveryState.installCandidate = updatedCandidate;
		pluginDiscoveryState.installQueue = pluginDiscoveryState.installQueue.map((queuedCandidate) =>
			installKey(queuedCandidate) === previousKey ? updatedCandidate : queuedCandidate
		);
		pluginDiscoveryState.activeInstallKey = nextKey;
		pluginDiscoveryState.installState = 'idle';
		pluginDiscoveryState.installMessage = '';
		persistInstallQueue();

		if (mode === 'configure') {
			if (nextMode === 'edit' && updatedCandidate.editContext) {
				const params = new URLSearchParams({
					pluginId: updatedCandidate.editContext.pluginId,
					installId: updatedCandidate.editContext.installId,
					packageFile: updatedCandidate.editContext.packageFile
				});
				void goto(resolve('configure') + `?${params.toString()}`, { replace: true });
			} else {
				void goto(resolve('configure'), { replace: true });
			}
		}
	}

	function removeInstallCandidate(candidate: PluginDiscoveryCandidate) {
		if (pluginDiscoveryState.installState === 'working') return;
		const key = installKey(candidate);
		clearConfigureDraft(key);
		const remaining = pluginDiscoveryState.installQueue.filter(
			(queuedCandidate) => installKey(queuedCandidate) !== key
		);
		pluginDiscoveryState.installQueue = remaining;
		persistInstallQueue();
		if (pluginDiscoveryState.activeInstallKey !== key) return;

		const nextCandidate = remaining[0];
		if (nextCandidate) {
			selectInstallCandidate(nextCandidate);
			if (mode === 'configure') {
				if (nextCandidate.mode === 'edit' && nextCandidate.editContext) {
					const params = new URLSearchParams({
						pluginId: nextCandidate.editContext.pluginId,
						installId: nextCandidate.editContext.installId,
						packageFile: nextCandidate.editContext.packageFile
					});
					void goto(resolve('configure') + `?${params.toString()}`, { replace: true });
				} else {
					void goto(resolve('configure'), { replace: true });
				}
			}
			return;
		}
		if (mode === 'configure') void goto(resolve('configure'), { replace: true });
		closeInstallDialog();
	}

	function closeInstallDialog() {
		if (pluginDiscoveryState.installState === 'working') return;
		pluginDiscoveryState.installDialogOpen = false;
		for (const candidate of pluginDiscoveryState.installQueue) {
			clearConfigureDraft(installKey(candidate));
		}
		pluginDiscoveryState.installQueue = [];
		pluginDiscoveryState.activeInstallKey = '';
		pluginDiscoveryState.installCandidate = null;
		persistInstallQueue();
		if (mode === 'install') void goto(resolve('discover'));
	}

	function handoffInstallCandidate(candidate: PluginDiscoveryCandidate) {
		const submittedKey = installKey(candidate);
		clearConfigureDraft(submittedKey);
		const submittedIndex = pluginDiscoveryState.installQueue.findIndex(
			(queuedCandidate) => installKey(queuedCandidate) === submittedKey
		);
		const remaining = [...pluginDiscoveryState.installQueue];
		if (submittedIndex !== -1) remaining.splice(submittedIndex, 1);
		pluginDiscoveryState.installQueue = remaining;
		pluginDiscoveryState.installState = 'idle';
		pluginDiscoveryState.installMessage = '';

		if (remaining.length) {
			const nextCandidate = remaining[0];
			pluginDiscoveryState.installDialogOpen = true;
			pluginDiscoveryState.activeInstallKey = installKey(nextCandidate);
			pluginDiscoveryState.installCandidate = nextCandidate;
		} else {
			pluginDiscoveryState.installDialogOpen = false;
			pluginDiscoveryState.activeInstallKey = '';
			pluginDiscoveryState.installCandidate = null;
		}
		persistInstallQueue();
	}

	async function installCandidate(
		selection: InstallDialogSelection,
		options: InstallDialogOptions
	) {
		const candidate = pluginDiscoveryState.installCandidate;
		const packageFiles =
			candidate?.packageFiles ?? (candidate?.packageFile ? [candidate.packageFile] : []);
		if (
			!candidate ||
			!packageFiles.includes(selection.packageFile) ||
			!candidate.versions.some((version) => version.value === selection.version) ||
			!selection.installIds.length ||
			!selection.destinationPath
		) {
			return;
		}
		const workflowPlugin = installPlugin;
		if (!workflowPlugin) return;

		const applyDiscovery: NonNullable<InstallWorkflowCallbacks['applyDiscovery']> = (response) =>
			setDiscoveryState(response.installs, response.plugins, response.targets);
		const postInstallActions: NonNullable<InstallWorkflowCallbacks['postInstallActions']> = async (
			request,
			postInstallOptions,
			response
		) => {
			const messages: string[] = [];
			if (postInstallOptions.openInstalledFolder) {
				try {
					await runHoudiniPluginAction({
						action: 'open-path',
						installId: request.installIds[0],
						path: request.destinationPath
					});
				} catch (error) {
					messages.push(error instanceof Error ? error.message : String(error));
				}
			}
			if (postInstallOptions.openInstalledConfig) {
				try {
					const installedPlugin = response.plugins.find((plugin) =>
						sameRepositoryUrl(plugin.repositoryUrl, request.repositoryUrl)
					);
					if (!installedPlugin) throw new Error('The installed package config was not found.');
					await runHoudiniPluginAction({
						pluginId: installedPlugin.id,
						action: 'open-config',
						installId: request.installIds[0]
					});
				} catch (error) {
					messages.push(error instanceof Error ? error.message : String(error));
				}
			}
			return messages;
		};

		if (candidate.mode === 'edit' && candidate.editContext) {
			pluginDiscoveryState.installState = 'working';
			pluginDiscoveryState.installMessage = '';
			setDiscoveryInstallController(null);
			try {
				const result = await runHoudiniPluginAction({
					action: 'update-config',
					pluginId: candidate.editContext.pluginId,
					installId: candidate.editContext.installId,
					configText: selection.correctedConfigText ?? selection.generatedConfigText
				});
				const discovery = result.discovery;
				if (!discovery) throw new Error('The updated config could not be rescanned.');
				setLibraryDiscoveryCache(discovery);
				setDiscoveryState(discovery.installs, discovery.plugins, discovery.targets);
				pluginDiscoveryState.installState = 'success';
				pluginDiscoveryState.installMessage = result.message;
				handoffInstallCandidate(candidate);
			} catch (error) {
				pluginDiscoveryState.installState = 'error';
				pluginDiscoveryState.installMessage =
					error instanceof Error ? error.message : String(error);
			}
			return;
		}

		if (mode === 'install' || mode === 'configure') {
			startInstallJob({
				plugin: workflowPlugin,
				selection,
				options,
				installs,
				identity: { repositoryUrl: candidate.repositoryUrl, packageFile: selection.packageFile },
				applyDiscovery,
				postInstallActions
			});
			handoffInstallCandidate(candidate);
			void goto(resolve('installs'));
			return;
		}

		await runPluginInstall(
			workflowPlugin,
			selection,
			options,
			installs,
			{
				applyDiscovery,
				setState: (state) => (pluginDiscoveryState.installState = state),
				setMessage: (message) => (pluginDiscoveryState.installMessage = message),
				setController: setDiscoveryInstallController,
				postInstallActions,
				onSuccess: () => {
					const completedKey = installKey(candidate);
					clearConfigureDraft(completedKey);
					const remaining = pluginDiscoveryState.installQueue.filter(
						(queuedCandidate) => installKey(queuedCandidate) !== completedKey
					);
					pluginDiscoveryState.installQueue = remaining;
					if (remaining.length) {
						const nextCandidate = remaining[0];
						pluginDiscoveryState.activeInstallKey = installKey(nextCandidate);
						pluginDiscoveryState.installCandidate = nextCandidate;
						pluginDiscoveryState.installState = 'idle';
						persistInstallQueue();
					} else {
						pluginDiscoveryState.installDialogOpen = false;
						pluginDiscoveryState.activeInstallKey = '';
						pluginDiscoveryState.installCandidate = null;
						persistInstallQueue();
						void goto(resolve('discover'));
					}
				}
			},
			{ repositoryUrl: candidate.repositoryUrl, packageFile: selection.packageFile }
		);
	}

	function cancelInstall() {
		cancelDiscoveryInstall();
	}
</script>

{#if mode === 'discover'}
	{#if loadingState === 'error'}
		<p class="discovery-page-message" role="alert">{loadingError}</p>
	{:else if loadingState === 'loading'}
		<p class="discovery-page-message" role="status">Loading Houdini installations...</p>
	{:else}
		<PluginDiscoverySection {installs} onInstallCandidate={openInstallDialog} />
	{/if}

	{#if pluginDiscoveryState.installMessage && !pluginDiscoveryState.installDialogOpen}
		<p class="discovery-page-message" role="status">{pluginDiscoveryState.installMessage}</p>
	{/if}
{:else if loadingState === 'error'}
	<p class="discovery-page-message" role="alert">{loadingError}</p>
{:else if loadingState === 'loading'}
	<p class="discovery-page-message" role="status">Loading Houdini installations...</p>
{:else if !installPlugin}
	{#if mode === 'configure'}
		<section class="configure-empty-state" aria-labelledby="configure-empty-title">
			<div class="configure-empty-icon" aria-hidden="true">
				<FolderHeart size={24} strokeWidth={1.8} />
			</div>
			<h1 id="configure-empty-title">Choose a plugin configuration</h1>
			<p>
				Open the Library to edit an installed plugin, or Discover a new plugin to add and configure.
			</p>
			<div class="configure-empty-actions">
				<a class="configure-empty-library-link" href={resolve('')}>
					<FolderHeart size={16} strokeWidth={1.8} aria-hidden="true" />
					Open Library
				</a>
				<a class="configure-empty-discover-link" href={resolve('discover')}>
					<Search size={16} strokeWidth={1.8} aria-hidden="true" />
					Discover plugins
				</a>
			</div>
		</section>
	{:else}
		<p class="discovery-page-message" role="status">
			Choose a plugin from
			<a href={resolve('discover')}>Discover Plugins</a> to start an installation.
		</p>
	{/if}
{:else}
	<nav
		class="install-queue"
		aria-label={mode === 'configure'
			? 'Plugins queued for configuration'
			: 'Plugins queued for installation'}
	>
		<div class="install-queue-label">
			<span>{mode === 'configure' ? 'Configure queue' : 'Install queue'}</span>
			<strong>{pluginDiscoveryState.installQueue.length}</strong>
		</div>
		<div class="install-queue-items">
			{#each pluginDiscoveryState.installQueue as candidate (installKey(candidate))}
				<div
					class={[
						'install-queue-item',
						{ active: installKey(candidate) === pluginDiscoveryState.activeInstallKey }
					]}
				>
					<button
						type="button"
						class="install-queue-select"
						disabled={pluginDiscoveryState.installState === 'working'}
						onclick={() => selectInstallCandidate(candidate)}
					>
						<span class={['queue-mode-icon', candidate.mode === 'edit' ? 'edit' : 'install']}>
							{#if candidate.mode === 'edit'}
								<Pencil size={12} strokeWidth={2} aria-hidden="true" />
							{:else}
								<Download size={12} strokeWidth={2} aria-hidden="true" />
							{/if}
						</span>
						<span>{candidate.name}</span>
						<code>{candidate.packageFile}</code>
						<span class={['queue-mode-badge', candidate.mode === 'edit' ? 'edit' : 'install']}>
							{candidate.mode === 'edit' ? 'Edit' : 'Install'}
						</span>
					</button>
					<button
						type="button"
						class="install-queue-remove"
						aria-label={`Remove ${candidate.name} from install queue`}
						title={`Remove ${candidate.name}`}
						disabled={pluginDiscoveryState.installState === 'working'}
						onclick={() => removeInstallCandidate(candidate)}
					>
						<X size={14} strokeWidth={2} aria-hidden="true" />
					</button>
				</div>
			{/each}
		</div>
	</nav>
	{#await import('#lib/plugin-install/PluginInstallDialog.svelte')}
		<p class="discovery-page-message" role="status">Opening installer…</p>
	{:then { default: PluginInstallDialog }}
		{#key pluginDiscoveryState.activeInstallKey}
			<PluginInstallDialog
				plugin={installPlugin}
				versions={installVersionOptions}
				{installs}
				{targets}
				remoteSourceOptions={hpmPluginDestination ? [hpmPluginDestination] : []}
				{hpmPluginDestination}
				installState={pluginDiscoveryState.installState}
				message={pluginDiscoveryState.installMessage}
				presentation="page"
				mode={pluginDiscoveryState.installCandidate?.mode ?? 'install'}
				editContext={pluginDiscoveryState.installCandidate?.editContext}
				initialConfigureState={pluginDiscoveryState.installCandidate?.configureState}
				onClose={closeInstallDialog}
				onCancel={cancelInstall}
				onInstall={installCandidate}
				onConfigureStateChange={persistConfigureState}
				onModeChange={changeInstallCandidateMode}
			/>
		{/key}
	{:catch}
		<p class="discovery-page-message" role="alert">
			Could not load the installer. Reload this page to try again.
		</p>
	{/await}
{/if}

<style>
	.configure-empty-state {
		width: min(560px, calc(100% - 32px));
		min-height: 320px;
		margin: 10vh auto 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 10px;
		text-align: center;
	}

	.configure-empty-icon {
		display: grid;
		width: 52px;
		height: 52px;
		margin-bottom: 4px;
		place-items: center;
		border: 1px solid rgba(57, 155, 130, 0.42);
		border-radius: 50%;
		background: rgba(57, 155, 130, 0.1);
		color: #55b79d;
		box-shadow: 0 12px 30px rgba(9, 14, 15, 0.22);
	}

	.configure-empty-state h1 {
		margin: 0;
		font-size: 20px;
		font-weight: 600;
	}

	.configure-empty-state p {
		max-width: 420px;
		margin: 0;
		color: var(--text-muted);
		font-size: 13px;
		line-height: 1.55;
	}

	.configure-empty-library-link {
		display: inline-flex;
		min-height: 38px;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 0 14px;
		border: 1px solid rgba(57, 155, 130, 0.55);
		border-radius: 6px;
		background: #2e8065;
		color: #f2fff9;
		font-size: 12px;
		font-weight: 600;
		text-decoration: none;
		box-shadow: 0 8px 24px rgba(9, 14, 15, 0.18);
	}

	.configure-empty-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
		margin-top: 8px;
	}

	.configure-empty-discover-link {
		display: inline-flex;
		min-height: 38px;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 0 14px;
		border: 1px solid rgba(57, 155, 130, 0.55);
		border-radius: 6px;
		background: #2e8065;
		color: #f2fff9;
		font-size: 12px;
		font-weight: 600;
		text-decoration: none;
		box-shadow: 0 8px 24px rgba(9, 14, 15, 0.18);
	}

	.configure-empty-discover-link:hover,
	.configure-empty-discover-link:focus-visible {
		border-color: #55b79d;
		background: #399b82;
		outline: none;
	}

	.configure-empty-library-link:hover,
	.configure-empty-library-link:focus-visible {
		border-color: #55b79d;
		background: #399b82;
		outline: none;
	}

	.discovery-page-message {
		width: min(1180px, calc(100% - 32px));
		margin: 18px auto 0;
		padding: 14px 16px;
		border: 1px solid var(--line);
		border-radius: 8px;
		color: var(--text-muted);
	}

	.discovery-page-message a {
		color: var(--text);
		font-weight: 600;
	}

	.install-queue {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		margin-bottom: 14px;
		padding: 7px 9px;
		border: 1px solid var(--line);
		border-radius: 7px;
		background: rgba(255, 255, 255, 0.025);
	}

	.install-queue-label {
		display: inline-flex;
		align-items: center;
		flex: 0 0 auto;
		gap: 6px;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.install-queue-label strong {
		color: var(--accent-orange);
		font-size: 11px;
	}

	.install-queue-items {
		display: flex;
		min-width: 0;
		align-items: center;
		gap: 6px;
		overflow-x: auto;
		padding: 1px 0;
	}

	.install-queue-item {
		display: flex;
		min-width: 0;
		flex: 0 0 auto;
		align-items: center;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.12);
	}

	.install-queue-item.active {
		border-color: rgba(57, 155, 130, 0.7);
		background: rgba(57, 155, 130, 0.1);
	}

	.install-queue-select,
	.install-queue-remove {
		border: 0;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}

	.install-queue-select {
		display: flex;
		min-width: 0;
		max-width: 240px;
		align-items: center;
		gap: 7px;
		padding: 5px 7px;
		font-size: 11px;
		text-align: left;
	}

	.install-queue-select span,
	.install-queue-select code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.queue-mode-icon,
	.queue-mode-badge {
		flex: 0 0 auto;
	}

	.queue-mode-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--text-dim);
	}

	.queue-mode-icon.edit {
		color: #79aee8;
	}

	.queue-mode-badge {
		padding: 2px 5px;
		border: 1px solid var(--line);
		border-radius: 999px;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 9px;
		text-transform: uppercase;
	}

	.queue-mode-badge.edit {
		border-color: rgba(121, 174, 232, 0.55);
		color: #9dc7ef;
	}

	.install-queue-select span {
		color: var(--text);
		font-weight: 600;
	}

	.install-queue-select code {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
	}

	.install-queue-select:hover,
	.install-queue-select:focus-visible,
	.install-queue-remove:hover,
	.install-queue-remove:focus-visible {
		color: var(--text);
		outline: none;
	}

	.install-queue-remove {
		display: inline-flex;
		align-items: center;
		align-self: stretch;
		padding: 0 7px;
		border-left: 1px solid var(--line);
	}

	.install-queue-remove:hover,
	.install-queue-remove:focus-visible {
		background: rgba(223, 109, 88, 0.12);
		color: #ffb09f;
	}

	@media (max-width: 620px) {
		.install-queue {
			align-items: flex-start;
			flex-direction: column;
			gap: 5px;
		}

		.install-queue-items {
			width: 100%;
		}
	}
</style>
