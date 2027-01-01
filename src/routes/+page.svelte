<script lang="ts">
	import { workspace } from '#lib/houdini/workspace.ts';
	import { loadHconfigFilters } from '#lib/settings/hconfig-settings.svelte.ts';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { SvelteSet } from 'svelte/reactivity';
	import { recordActivityEvent } from '#lib/activity/activity-history.svelte.ts';
	import type { ActivityEvent, ActivityEventStatus } from '#lib/activity/types.ts';
	import ActivationWorkspace from '#lib/activation-map/ActivationWorkspace.svelte';
	import ActivationDialogs from '#lib/activation-map/ActivationDialogs.svelte';
	import type { TargetIssueDetails } from '#lib/activation-map/target-issue-dialog.ts';
	import { getActivityHistoryRetention } from '#lib/settings/activity-settings.svelte.ts';
	import {
		createActivationGraph,
		isOfficialPlugin,
		OFFICIAL_NODE_ID
	} from '#lib/activation-map/model.ts';
	import {
		availablePluginUpdates,
		createPluginTargetGroups,
		gitCommitOption,
		isGitTagVersion,
		sortAndMarkLatestVersionOptions,
		type PluginDetailAction,
		type PluginDetailActionState
	} from '#lib/activation-map/plugin-detail.ts';
	import {
		createPluginUpdateItems,
		pinPluginUpdate,
		readPinnedPluginUpdates,
		unpinPluginUpdate,
		updatePreferenceKey,
		writePinnedPluginUpdates,
		type PinnedPluginUpdates,
		type PluginUpdateItem
	} from '#lib/activation-map/update-checker.ts';
	import {
		createIssueConfigOptions,
		createIssueItems,
		issueFilterForTarget,
		issueFilterId,
		type IssueItem
	} from '#lib/activation-map/issue-checker.ts';
	import type {
		ActivationEdge,
		ActivationNode,
		ActivationTarget,
		HoudiniInstall,
		PluginRecord
	} from '#lib/activation-map/types.ts';
	import { targetIssueMessages, targetIssueSummary } from '#lib/houdini/known-issues.ts';
	import type { HoudiniDiscoveryResponse } from '#lib/houdini/types.ts';
	import {
		responseStageTimestamp,
		scanStages,
		type ScanAction,
		type ScanStage,
		type ScanState,
		type ScanStatus
	} from '#lib/houdini/scan.ts';
	import { createScanOrchestrator } from '#lib/houdini/scan-orchestrator.svelte.ts';
	import type {
		InstallDialogOptions,
		InstallDialogPlugin,
		InstallDialogSelection,
		InstallVersionOption
	} from '#lib/plugin-install/types.ts';
	import AppHeader from '#lib/AppHeader.svelte';
	import {
		initializeLibraryViewPreference,
		libraryNavigationState,
		readLibraryDiscoveryCache,
		setLibraryDiscoveryCache
	} from '#lib/library-state.svelte.ts';
	import { fetchHoudiniDiscoverySnapshot, runHoudiniPluginAction } from '#lib/houdini/client.ts';
	import { runPluginInstall } from '#lib/plugin-install/install-workflow.ts';
	import { HPM_STORAGE_KEYS } from '#lib/settings/local-storage.ts';
	import Tooltip from '#lib/Tooltip.svelte';
	import { curatedPluginCatalog } from '#lib/plugin-discovery/catalog.ts';

	const selectedNodeStorageKey = HPM_STORAGE_KEYS.lastSelectedNode;
	const pinnedPluginUpdatesStorageKey = HPM_STORAGE_KEYS.pinnedPluginUpdates;
	const cachedDiscovery = readLibraryDiscoveryCache();

	let activeScan = $state<ScanAction | null>(null);
	let initialScanStarted = false;
	let hasDiscoverySnapshot = $state(cachedDiscovery !== null);
	let snapshotLoadState = $state<ScanState>(cachedDiscovery ? 'ready' : 'pending');
	let scanStatuses = $state<Record<ScanStage, ScanStatus>>({
		installs: { state: 'pending', error: '', source: 'none', scannedAt: null },
		plugins: { state: 'pending', error: '', source: 'none', scannedAt: null },
		git: { state: 'pending', error: '', source: 'none', scannedAt: null }
	});
	let activationPlugins = $state<PluginRecord[]>(cachedDiscovery?.plugins ?? []);
	let activationInstalls = $state<HoudiniInstall[]>(cachedDiscovery?.installs ?? []);
	let activationTargets = $state<ActivationTarget[]>(cachedDiscovery?.targets ?? []);
	let installDialogOpen = $state(false);
	let installState = $state<'idle' | 'working' | 'success' | 'error'>('idle');
	let installMessage = $state('');
	let installController: AbortController | null = null;
	let gitSyncState = $state<PluginDetailActionState>('idle');
	let gitSyncMessage = $state('');
	let pluginScanState = $state<PluginDetailActionState>('idle');
	let pluginActionState = $state<PluginDetailActionState>('idle');
	let issuesDialogOpen = $state(false);
	let updatesDialogOpen = $state(false);
	let issueCheckerFilterId = $state('all');
	let pinnedPluginUpdates = $state<PinnedPluginUpdates>({});
	let groupIssueBuilds = $state(false);
	let targetIssueDetails = $state<TargetIssueDetails | null>(null);
	let activationGraph = $derived(
		createActivationGraph(activationPlugins, activationInstalls, activationTargets)
	);
	let activationNodes = $derived<ActivationNode[]>(activationGraph.nodes);
	let activationEdges = $derived<ActivationEdge[]>(activationGraph.edges);
	let scanError = $derived.by(() => {
		const failedStage = scanStages.find(({ stage }) => scanStatuses[stage].state === 'error');
		return failedStage ? scanStatuses[failedStage.stage].error : '';
	});
	let discoveryState = $derived<'loading' | 'ready' | 'error'>(
		!hasDiscoverySnapshot &&
			(snapshotLoadState === 'pending' || snapshotLoadState === 'loading' || activeScan === 'all')
			? 'loading'
			: scanError && !hasDiscoverySnapshot
				? 'error'
				: 'ready'
	);
	let isScanActive = $derived(activeScan !== null);
	let enabledCount = $derived(
		activationTargets.filter((target) => target.status === 'enabled').length
	);
	let pluginCount = $derived(
		new Set(
			activationPlugins.filter((plugin) => !isOfficialPlugin(plugin)).map((plugin) => plugin.id)
		).size
	);
	let issueItems = $derived(
		createIssueItems(activationTargets, activationPlugins, activationInstalls)
	);
	let attentionCount = $derived(issueItems.length);
	let allPluginUpdateItems = $derived(
		createPluginUpdateItems(activationTargets, activationPlugins, activationInstalls)
	);
	let pluginUpdateItems = $derived(
		allPluginUpdateItems.filter((update) => !pinnedPluginUpdates[updatePreferenceKey(update)])
	);
	let pinnedPluginUpdateItems = $derived(
		allPluginUpdateItems.filter((update) => pinnedPluginUpdates[updatePreferenceKey(update)])
	);
	let updateCount = $derived(pluginUpdateItems.length);
	let issueConfigOptions = $derived(
		createIssueConfigOptions(activationTargets, activationInstalls)
	);
	let normalizedQuery = $derived(libraryNavigationState.searchQuery.trim().toLowerCase());
	let selectedGraphNodeId = $derived.by(() => {
		if (!libraryNavigationState.selectedNodeId) return null;
		if (activationNodes.some((node) => node.id === libraryNavigationState.selectedNodeId)) {
			return libraryNavigationState.selectedNodeId;
		}

		if (libraryNavigationState.selectedNodeId.startsWith('plugin:')) {
			const pluginId = libraryNavigationState.selectedNodeId.slice('plugin:'.length);
			const plugin = activationPlugins.find((item) => item.id === pluginId);
			if (plugin && isOfficialPlugin(plugin)) return OFFICIAL_NODE_ID;
		}

		return libraryNavigationState.selectedNodeId;
	});
	let filterButtonIsActive = $derived(
		libraryNavigationState.connectionFilterNodeId !== null &&
			(selectedGraphNodeId === null ||
				libraryNavigationState.connectionFilterNodeId === selectedGraphNodeId)
	);
	let selectedNode = $derived(
		selectedGraphNodeId
			? activationNodes.find((node) => node.id === selectedGraphNodeId)
			: undefined
	);
	let selectedPlugin = $derived(
		selectedNode?.data.kind === 'plugin'
			? activationPlugins.find((plugin) => `plugin:${plugin.id}` === selectedNode.id)
			: undefined
	);
	let selectedInstall = $derived(
		selectedNode?.data.kind === 'install'
			? activationInstalls.find((install) => install.id === selectedNode.id)
			: undefined
	);
	let selectedOfficialPlugins = $derived(
		selectedNode?.data.kind === 'official' ? activationPlugins.filter(isOfficialPlugin) : []
	);
	let selectedPluginCatalogEntry = $derived(
		selectedPlugin
			? curatedPluginCatalog.find(
					(entry) =>
						entry.repositoryUrl.trim().toLowerCase() ===
						selectedPlugin.repositoryUrl?.trim().toLowerCase()
				)
			: undefined
	);
	let selectedPluginVersions = $derived.by(() => {
		if (!selectedPlugin) return [];
		const curatedEntry = selectedPluginCatalogEntry;
		return [
			...(selectedPlugin.availableVersions ?? []),
			...(curatedEntry?.pinnedCommit ? [curatedEntry.pinnedCommit] : [])
		].filter((version, index, versions) => versions.indexOf(version) === index);
	});
	let selectedPluginCommitOption = $derived(
		selectedPlugin && !selectedPluginCatalogEntry ? gitCommitOption(selectedPlugin) : null
	);
	let selectedPluginVersionOptions = $derived<InstallVersionOption[]>(
		sortAndMarkLatestVersionOptions([
			...(selectedPluginCommitOption ? [selectedPluginCommitOption] : []),
			...selectedPluginVersions.map<InstallVersionOption>((version) => ({
				value: version,
				kind: isGitTagVersion(version) ? ('tag' as const) : ('commit' as const),
				...(selectedPlugin?.availableVersionDates?.[version]
					? { date: selectedPlugin.availableVersionDates[version] }
					: {}),
				url:
					isGitTagVersion(version) && selectedPlugin?.repositoryUrl
						? `${selectedPlugin.repositoryUrl}/releases/tag/${encodeURIComponent(version)}`
						: selectedPlugin?.repositoryUrl
							? `${selectedPlugin.repositoryUrl}/commit/${encodeURIComponent(version)}`
							: undefined
			}))
		])
	);
	let selectedPluginUpdates = $derived(
		selectedPlugin
			? availablePluginUpdates(selectedPlugin).filter((version) =>
					pluginUpdateItems.some(
						(update) => update.pluginId === selectedPlugin.id && update.latestVersion === version
					)
				)
			: []
	);
	let remoteSourceOptions = $derived.by(() => {
		const sourcePaths = (selectedPlugin?.sources ?? [])
			.filter((source) => source.exists)
			.map((source) => source.path);
		const hpmPath = hpmPluginDestination;
		return [...new Set(hpmPath ? [...sourcePaths, hpmPath] : sourcePaths)];
	});
	let hpmPluginDestination = $derived.by(() => {
		const plugin = selectedPlugin;
		if (!plugin) return '';
		const userPreferences = activationInstalls[0]?.userPreferences;
		const pluginSlug = plugin.id.split(':').at(-1)?.trim();
		if (!userPreferences || !pluginSlug) return '';

		const separator = userPreferences.includes('\\') ? '\\' : '/';
		const documentsPath = userPreferences.replace(/[\\/]houdini[^\\/]*$/i, '');
		return `${documentsPath}${separator}HPM${separator}plugins${separator}${pluginSlug}`;
	});
	let installPlugin = $derived.by<InstallDialogPlugin | undefined>(() => {
		if (!selectedPlugin || !selectedPluginCatalogEntry) return selectedPlugin;

		return {
			...selectedPlugin,
			provenanceSource: 'catalog',
			pinnedCommit: selectedPluginCatalogEntry.pinnedCommit,
			manifestBlobSha: selectedPluginCatalogEntry.manifestBlobSha
		};
	});
	let installVersionOptions = $derived<InstallVersionOption[]>(selectedPluginVersionOptions);
	let installRemoteSourceOptions = $derived(remoteSourceOptions);
	let installHpmPluginDestination = $derived(hpmPluginDestination);
	let filteredPlugins = $derived.by(() => {
		if (!normalizedQuery) return activationPlugins;

		return activationPlugins.filter((plugin) =>
			[plugin.name, plugin.version, plugin.source, plugin.author ?? '', ...plugin.tags]
				.join(' ')
				.toLowerCase()
				.includes(normalizedQuery)
		);
	});
	let selectedConnectedNodeIds = $derived.by(() => {
		if (!selectedGraphNodeId) return null;

		const connectedNodeIds = new SvelteSet([selectedGraphNodeId]);
		for (const edge of activationEdges) {
			if (edge.source === selectedGraphNodeId || edge.target === selectedGraphNodeId) {
				connectedNodeIds.add(edge.source);
				connectedNodeIds.add(edge.target);
			}
		}

		return connectedNodeIds;
	});
	let mapNodes = $derived(
		activationNodes.map((node) => ({
			...node,
			selected: node.id === selectedGraphNodeId,
			data: {
				...node.data,
				dimmed: selectedConnectedNodeIds !== null && !selectedConnectedNodeIds.has(node.id)
			}
		}))
	);
	let visibleMapNodes = $derived.by(() => {
		let candidateNodes = mapNodes;
		if (libraryNavigationState.connectionFilterNodeId) {
			const connectedNodeIds = new SvelteSet([libraryNavigationState.connectionFilterNodeId]);
			for (const edge of activationEdges) {
				if (
					edge.source === libraryNavigationState.connectionFilterNodeId ||
					edge.target === libraryNavigationState.connectionFilterNodeId
				) {
					connectedNodeIds.add(edge.source);
					connectedNodeIds.add(edge.target);
				}
			}
			candidateNodes = mapNodes.filter((node) => connectedNodeIds.has(node.id));
		}

		if (!normalizedQuery) return candidateNodes;

		const matchingPluginIds = filteredPlugins.map((plugin) => `plugin:${plugin.id}`);
		const matchingIds = activationNodes
			.filter((node) => matchingPluginIds.includes(node.id))
			.map((node) => node.id);
		if (filteredPlugins.some(isOfficialPlugin) && !matchingIds.includes(OFFICIAL_NODE_ID)) {
			matchingIds.push(OFFICIAL_NODE_ID);
		}

		for (const edge of activationEdges) {
			if (matchingIds.includes(edge.source) && !matchingIds.includes(edge.target)) {
				matchingIds.push(edge.target);
			}
		}

		return candidateNodes.filter((node) => matchingIds.includes(node.id));
	});
	let visibleNodeIds = $derived(visibleMapNodes.map((node) => node.id));
	// Compute the edges that are visible based on the currently visible nodes and highlight edges connected to the selected node.
	let visibleMapEdges = $derived(
		activationEdges
			.filter(
				(edge) => visibleNodeIds.includes(edge.source) && visibleNodeIds.includes(edge.target)
			)
			.flatMap((edge) => {
				const isConnectedToSelectedNode =
					selectedGraphNodeId !== null &&
					(edge.source === selectedGraphNodeId || edge.target === selectedGraphNodeId);
				if (!isConnectedToSelectedNode) return [edge];

				const outlineStyle =
					(typeof edge.style === 'string' ? edge.style : '')
						.replace(/stroke: [^;]+;/, 'stroke: #090d0e;')
						.replace(/stroke-width: [^;]+;/, 'stroke-width: 8;') + ' pointer-events: none;';
				const selectedStyle =
					(typeof edge.style === 'string' ? edge.style : '').replace(
						/stroke: [^;]+;/,
						'stroke: var(--accent-orange);'
					) + ' pointer-events: none;';

				return [
					{
						...edge,
						id: `${edge.id}-selection-outline`,
						selectable: false,
						interactionWidth: 0,
						style: outlineStyle
					},
					{ ...edge, selectable: false, interactionWidth: 0, style: selectedStyle }
				];
			})
	);
	let selectedTargets = $derived.by(() => {
		if (selectedPlugin) {
			return activationTargets.filter((target) => target.pluginId === selectedPlugin.id);
		}

		if (selectedOfficialPlugins.length) {
			const officialIds = selectedOfficialPlugins.map((plugin) => plugin.id);
			return activationTargets.filter((target) => officialIds.includes(target.pluginId));
		}

		if (selectedInstall) {
			return activationTargets.filter((target) => target.installId === selectedInstall.id);
		}

		return [];
	});
	let selectedPluginTargetGroups = $derived.by(() => {
		const plugin = selectedPlugin;
		if (!plugin) return [];
		return createPluginTargetGroups(plugin, activationInstalls, activationTargets);
	});

	function openTargetIssueDetails(install: HoudiniInstall, target: ActivationTarget) {
		targetIssueDetails = {
			installId: install.id,
			installLabel: install.label,
			packageFile: target.packageFile,
			target,
			summary: targetIssueSummary(target),
			messages: targetIssueMessages(target)
		};
	}

	function closeTargetIssueDetails() {
		targetIssueDetails = null;
	}

	function openTargetConfigDialog(install: HoudiniInstall, target: ActivationTarget) {
		const plugin = activationPlugins.find((p) => p.id === target.pluginId);
		if (!plugin || isScanActive || pluginActionState === 'working') return;

		const params = new URLSearchParams({
			pluginId: plugin.id,
			installId: install.id,
			packageFile: target.packageFile,
			packagePath: target.packagePath ?? ''
		});
		void goto(resolve('configure') + `?${params.toString()}`);
	}

	function recordScanActivity(
		stage: ScanStage,
		status: ActivityEventStatus,
		pluginIds: string[] = [],
		message = ''
	) {
		const plugin =
			pluginIds.length === 1
				? activationPlugins.find((candidate) => candidate.id === pluginIds[0])
				: undefined;
		const title =
			stage === 'git'
				? plugin
					? `Git metadata sync ${status === 'success' ? 'complete' : 'failed'} for ${plugin.name}`
					: `Git metadata sync ${status === 'success' ? 'complete' : 'failed'}`
				: stage === 'plugins'
					? plugin
						? `Plugin config scan ${status === 'success' ? 'complete' : 'failed'} for ${plugin.name}`
						: `Plugin scan ${status === 'success' ? 'complete' : 'failed'}`
					: `Houdini install scan ${status === 'success' ? 'complete' : 'failed'}`;
		const detail =
			status === 'success'
				? plugin
					? plugin.name
					: stage === 'git'
						? 'Workspace Git metadata'
						: stage === 'plugins'
							? 'Workspace plugin inventory'
							: 'Detected Houdini installations'
				: message;

		recordActivity({
			kind: stage === 'git' ? 'sync' : 'scan',
			status,
			title,
			detail
		});
	}

	function applyDiscovery(response: HoudiniDiscoveryResponse, liveStage?: ScanAction) {
		setLibraryDiscoveryCache(response);
		activationPlugins = response.plugins;
		activationInstalls = response.installs;
		activationTargets = response.targets;
		hasDiscoverySnapshot = true;

		for (const { stage } of scanStages) {
			const timestamp = responseStageTimestamp(response, stage);
			if (response.source === 'saved') {
				setScanStatus(
					stage,
					timestamp ? 'ready' : 'pending',
					'',
					timestamp ? 'saved' : 'none',
					timestamp
				);
				continue;
			}

			if (liveStage === 'all' || liveStage === stage) {
				setScanStatus(
					stage,
					timestamp ? 'ready' : 'pending',
					'',
					timestamp ? 'live' : 'none',
					timestamp
				);
			} else if (!scanStatuses[stage].scannedAt && timestamp) {
				setScanStatus(stage, 'ready', '', 'live', timestamp);
			}
		}
	}

	function reconcileSelectedNode(response: HoudiniDiscoveryResponse) {
		const selectionStillExists = libraryNavigationState.selectedNodeId
			? libraryNavigationState.selectedNodeId === OFFICIAL_NODE_ID
				? response.plugins.some(isOfficialPlugin)
				: response.plugins.some(
						(plugin) => `plugin:${plugin.id}` === libraryNavigationState.selectedNodeId
					) ||
					response.installs.some((install) => install.id === libraryNavigationState.selectedNodeId)
			: false;
		if (selectionStillExists) return;

		libraryNavigationState.selectedNodeId = null;
		persistSelectedNode(null);
	}

	function restoreSelectedNode() {
		if (libraryNavigationState.selectedNodeId) return;
		try {
			libraryNavigationState.selectedNodeId = localStorage.getItem(selectedNodeStorageKey);
		} catch {
			libraryNavigationState.selectedNodeId = null;
		}
	}

	function persistSelectedNode(id: string | null) {
		try {
			if (id) {
				localStorage.setItem(selectedNodeStorageKey, id);
			} else {
				localStorage.removeItem(selectedNodeStorageKey);
			}
		} catch {
			return;
		}
	}

	function restorePinnedPluginUpdates() {
		pinnedPluginUpdates = readPinnedPluginUpdates(localStorage, pinnedPluginUpdatesStorageKey);
	}

	function setScanStatus(
		stage: ScanStage,
		state: ScanState,
		error = '',
		source = scanStatuses[stage].source,
		scannedAt = scanStatuses[stage].scannedAt
	) {
		scanStatuses[stage] = { state, error, source, scannedAt };
	}

	function getErrorMessage(error: unknown) {
		return error instanceof Error ? error.message : String(error);
	}

	function recordActivity(event: Omit<ActivityEvent, 'id' | 'timestamp'>) {
		recordActivityEvent(event, getActivityHistoryRetention());
	}

	function selectNode(id: string | null) {
		installDialogOpen = false;
		libraryNavigationState.selectedNodeId = id;
		persistSelectedNode(id);
		installState = 'idle';
		installMessage = '';
		gitSyncState = 'idle';
		gitSyncMessage = '';
		pluginScanState = 'idle';
		pluginActionState = 'idle';
	}

	function toggleConnectionFilter() {
		if (!selectedGraphNodeId) {
			libraryNavigationState.connectionFilterNodeId = null;
			return;
		}
		libraryNavigationState.connectionFilterNodeId =
			libraryNavigationState.connectionFilterNodeId === selectedGraphNodeId
				? null
				: selectedGraphNodeId;
	}

	function openIssuesDialog(target?: ActivationTarget) {
		issuesDialogOpen = true;
		issueCheckerFilterId = target ? issueFilterId(issueFilterForTarget(target)) : 'all';
	}

	function closeIssuesDialog() {
		issuesDialogOpen = false;
		issueCheckerFilterId = 'all';
	}

	function openUpdatesDialog() {
		updatesDialogOpen = true;
	}

	function closeUpdatesDialog() {
		updatesDialogOpen = false;
	}

	function keepCurrentPluginVersion(update: PluginUpdateItem) {
		pinnedPluginUpdates = pinPluginUpdate(pinnedPluginUpdates, update);
		writePinnedPluginUpdates(localStorage, pinnedPluginUpdatesStorageKey, pinnedPluginUpdates);
		recordActivity({
			kind: 'plugin',
			status: 'success',
			title: 'Plugin update pinned',
			detail: `${update.pluginName} ${update.currentVersion} pinned for ${update.installLabel}; latest available is ${update.latestVersion}`
		});
	}

	function unpinPluginVersion(update: PluginUpdateItem) {
		pinnedPluginUpdates = unpinPluginUpdate(pinnedPluginUpdates, update);
		writePinnedPluginUpdates(localStorage, pinnedPluginUpdatesStorageKey, pinnedPluginUpdates);
		recordActivity({
			kind: 'plugin',
			status: 'success',
			title: 'Plugin update unpinned',
			detail: `${update.pluginName} on ${update.installLabel} can receive updates again`
		});
	}

	function selectPluginUpdate(update: PluginUpdateItem) {
		closeUpdatesDialog();
		libraryNavigationState.view = 'map';
		selectNode(`plugin:${update.pluginId}`);
	}

	function selectIssue(issue: IssueItem, target: ActivationTarget) {
		libraryNavigationState.view = 'map';
		libraryNavigationState.searchQuery = '';
		closeIssuesDialog();
		libraryNavigationState.focusNodeId = issue.nodeId;
		selectNode(issue.nodeId);
		const install = activationInstalls.find((item) => item.id === target.installId);
		if (install) openTargetIssueDetails(install, target);
	}

	function handleIssueFilterChange(filterId: string) {
		issueCheckerFilterId = filterId;
	}

	function handleGroupIssueBuildsChange(value: boolean) {
		groupIssueBuilds = value;
	}

	function handleOpenTargetConfig(installId: string) {
		const target = targetIssueDetails?.target;
		if (target?.packagePath)
			void runSelectedPluginAction({
				action: 'open-config',
				installId,
				pluginId: target.pluginId,
				packagePath: target.packagePath
			});
	}

	function handleOpenTargetEditor(installId: string, target: ActivationTarget) {
		const install = activationInstalls.find((candidate) => candidate.id === installId);
		if (install) openTargetConfigDialog(install, target);
	}

	async function openRemotePluginConfigure() {
		const plugin = selectedPlugin;
		if (!plugin?.repositoryUrl) return;
		const params = new URLSearchParams({
			repository: plugin.repositoryUrl,
			ref: selectedPluginVersions[0] || 'HEAD'
		});
		await goto(resolve('configure') + '?' + params);
	}
	async function openInstallPath(path: string) {
		try {
			await runHoudiniPluginAction({
				action: 'open-path',
				installId: selectedInstall?.id ?? '',
				path
			});
		} catch {
			// The path action is best effort; the selected install remains unchanged.
		}
	}

	function closeInstallDialog() {
		if (installState === 'working') return;
		installDialogOpen = false;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		if (issuesDialogOpen) closeIssuesDialog();
		if (updatesDialogOpen) closeUpdatesDialog();
		if (targetIssueDetails) closeTargetIssueDetails();
		if (installDialogOpen && installState !== 'working') closeInstallDialog();
	}

	async function rescanSelectedPluginConfigs() {
		const plugin = selectedPlugin;
		if (!plugin || isScanActive) return;
		pluginScanState = 'working';
		const refreshed = await runStage('plugins', [plugin.id]);
		if (selectedPlugin?.id !== plugin.id) return;
		if (refreshed) {
			pluginScanState = 'success';
		} else {
			pluginScanState = 'error';
		}
	}

	async function rescanSelectedInstall() {
		if (!selectedInstall || isScanActive) return false;
		return await runStage('installs');
	}

	async function runSelectedPluginAction(request: PluginDetailAction) {
		const plugin = request.pluginId
			? (activationPlugins.find((candidate) => candidate.id === request.pluginId) ?? selectedPlugin)
			: selectedPlugin;
		if (!plugin || isScanActive || pluginActionState === 'working') return;

		const targetInstall =
			request.action === 'set-enabled'
				? activationInstalls.find((install) => install.id === request.installId)
				: undefined;
		try {
			if (request.action === 'set-enabled' && targetInstall && request.packagePath) {
				const target = activationTargets.find(
					(t) => t.packagePath === request.packagePath && t.installId === targetInstall.id
				);
				if (
					target &&
					(target.conditional ||
						activationTargets.some(
							(t) =>
								t.packagePath &&
								((t.packagePath === target.packagePath && t.installId !== target.installId) ||
									(request.enabled &&
										t.pluginId === plugin.id &&
										t.installId === target.installId &&
										t.packagePath !== target.packagePath &&
										t.enabled !== false))
						))
				) {
					openTargetConfigDialog(targetInstall, target);
					return;
				}
			}
			pluginActionState = 'working';
			if (request.action === 'remove-source') {
				const selection = {
					pluginId: plugin.id,
					sourcePath: request.sourcePath,
					mode: request.mode
				};
				const { review } = await workspace({ ...selection, action: 'review-source' });
				if (!review?.digest) throw Error('Could not verify the linked configs.');
				const heading = {
					archive: 'Archive this checkout and remove linked configs?',
					unlink: 'Remove linked configs and keep the source folder?',
					disable: 'Disable the linked configs and keep all files?',
					recycle: 'Move this checkout to the Recycle Bin and remove linked configs?'
				}[request.mode];
				const prompt = [
					heading,
					request.sourcePath,
					'',
					request.mode === 'disable'
						? 'Disable for every build using these files'
						: 'Remove these files for all Houdini builds that use them',
					...review.files.map((file) => file.path),
					...review.warnings,
					'',
					request.mode === 'recycle'
						? 'To recover, restore the folder from the Recycle Bin first. Configure → Undo last change restores only the configs.'
						: 'Use Undo last change in Configure before making another change to restore these files.',
					'Restart Houdini after applying.'
				];
				if (!window.confirm(prompt.join('\n'))) {
					pluginActionState = 'idle';
					return;
				}
				const result = await workspace({
					...selection,
					action: 'apply-source',
					digest: review.digest
				});
				if (result.discovery) applyDiscovery(result.discovery, 'all');
				pluginActionState = 'success';
				const verb = {
					disable: 'Disabled configs for',
					unlink: 'Unlinked',
					archive: 'Archived',
					recycle: 'Recycled'
				}[request.mode];
				recordActivity({
					kind: 'plugin',
					status: 'success',
					title: verb + ' ' + plugin.name,
					detail: request.sourcePath
				});
				return;
			}
			const result = await runHoudiniPluginAction({ pluginId: plugin.id, ...request });
			if (result.discovery) applyDiscovery(result.discovery, 'plugins');
			pluginActionState = 'success';
			if (request.action === 'set-enabled') {
				recordActivity({
					kind: 'plugin',
					status: 'success',
					title: `${request.enabled ? 'Enabled' : 'Disabled'} ${plugin.name}`,
					detail: targetInstall?.label ?? 'Selected Houdini install'
				});
			}
		} catch (error) {
			pluginActionState = 'error';
			if (request.action === 'remove-source') window.alert(getErrorMessage(error));
			if (request.action === 'set-enabled') {
				recordActivity({
					kind: 'plugin',
					status: 'error',
					title: `${request.enabled ? 'Enable' : 'Disable'} ${plugin.name} failed`,
					detail: getErrorMessage(error)
				});
			}
		}
	}

	async function installSelectedPlugin(
		selection: InstallDialogSelection,
		options: InstallDialogOptions
	) {
		if (
			!selectedPlugin ||
			!installPlugin ||
			!selectedPluginVersions.includes(selection.version) ||
			!selection.installIds.length ||
			!selection.destinationPath
		) {
			return;
		}
		await runPluginInstall(installPlugin, selection, options, activationInstalls, {
			applyDiscovery: (response) => {
				applyDiscovery(response, 'all');
				installDialogOpen = false;
			},
			setState: (state) => (installState = state),
			setMessage: (message) => (installMessage = message),
			setController: (controller) => (installController = controller),
			recordActivity,
			getErrorMessage
		});
	}

	function cancelInstall() {
		installController?.abort();
	}

	async function syncSelectedPluginGit() {
		const plugin = selectedPlugin;
		if (!plugin?.repositoryUrl || isScanActive) return;

		gitSyncState = 'working';
		gitSyncMessage = '';
		const synced = await runStage('git', [plugin.id]);
		if (selectedPlugin?.id !== plugin.id) return;

		if (synced) {
			gitSyncState = 'success';
			gitSyncMessage = 'Git metadata synced';
		} else {
			gitSyncState = 'error';
			gitSyncMessage = scanStatuses.git.error || 'Git metadata sync failed';
		}
	}

	async function loadInitialDiscovery() {
		const cachedDiscovery = readLibraryDiscoveryCache();
		if (cachedDiscovery) {
			snapshotLoadState = 'ready';
			applyDiscovery(cachedDiscovery);
			reconcileSelectedNode(cachedDiscovery);
			return;
		}

		snapshotLoadState = 'loading';
		try {
			const snapshot = await fetchHoudiniDiscoverySnapshot();
			snapshotLoadState = 'ready';
			if (snapshot) {
				applyDiscovery(snapshot);
				reconcileSelectedNode(snapshot);
				recordActivity({
					kind: 'scan',
					status: 'success',
					title: 'Discovery snapshot restored',
					detail: 'Saved workspace snapshot'
				});
				return;
			}
		} catch {
			snapshotLoadState = 'error';
		}

		await runInitialScan();
	}

	const scanOrchestrator = createScanOrchestrator({
		stages: scanStages.map(({ stage }) => stage),
		getActiveScan: () => activeScan,
		setActiveScan: (scan) => (activeScan = scan),
		getInitialScanStarted: () => initialScanStarted,
		setInitialScanStarted: (started) => (initialScanStarted = started),
		getScanStatus: (stage) => scanStatuses[stage],
		setScanStatus,
		applyDiscovery,
		reconcileSelectedNode,
		recordScanActivity,
		getErrorMessage
	});

	const runStage = scanOrchestrator.runStage;
	const cancelScan = scanOrchestrator.cancelScan;
	const runInitialScan = scanOrchestrator.runInitialScan;
	const runGlobalScan = scanOrchestrator.runGlobalScan;

	onMount(() => {
		loadHconfigFilters();
		initializeLibraryViewPreference(localStorage);
		restoreSelectedNode();
		restorePinnedPluginUpdates();
		void loadInitialDiscovery();
	});
</script>

<svelte:head>
	<title>HPM / Activation Map</title>
	<meta
		name="description"
		content="See which Houdini plugins are active across every detected install."
	/>
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="page-shell px-3.5 pb-4 sm:px-6 lg:px-10">
	<Tooltip />
	<AppHeader activeSection="library" />

	<main class="page-main mx-auto">
		<div class="mb-2 flex justify-end">
			<a class="text-sm underline underline-offset-4" href={resolve('configure') + '?storage'}
				>Manage downloaded versions</a
			>
		</div>
		<ActivationWorkspace
			view={libraryNavigationState.view}
			searchQuery={libraryNavigationState.searchQuery}
			selectedNodeId={libraryNavigationState.selectedNodeId}
			{selectedGraphNodeId}
			connectionFilterNodeId={libraryNavigationState.connectionFilterNodeId}
			focusNodeId={libraryNavigationState.focusNodeId}
			{isScanActive}
			{scanStages}
			{scanStatuses}
			{scanError}
			{discoveryState}
			{snapshotLoadState}
			{hasDiscoverySnapshot}
			{activationPlugins}
			{activationInstalls}
			{activationTargets}
			{filteredPlugins}
			{visibleMapNodes}
			{visibleMapEdges}
			{selectedPlugin}
			{selectedOfficialPlugins}
			{selectedInstall}
			{selectedTargets}
			{selectedPluginTargetGroups}
			selectedPluginGitSource={selectedPlugin?.sources?.find(
				(source) => source.exists && source.versionSource === 'git'
			)}
			{selectedPluginVersions}
			{selectedPluginUpdates}
			{pluginCount}
			{enabledCount}
			{attentionCount}
			{updateCount}
			{issuesDialogOpen}
			{updatesDialogOpen}
			{filterButtonIsActive}
			{pluginScanState}
			{pluginActionState}
			{gitSyncState}
			{gitSyncMessage}
			{installState}
			{installMessage}
			onGlobalScan={() => void runGlobalScan()}
			onCancelScan={cancelScan}
			onScanStage={(stage) => void runStage(stage)}
			onInitialScan={() => void runInitialScan()}
			onOpenIssues={() => openIssuesDialog()}
			onOpenUpdates={openUpdatesDialog}
			onToggleConnectionFilter={toggleConnectionFilter}
			onClearSearch={() => (libraryNavigationState.searchQuery = '')}
			onSearchQueryChange={(value) => (libraryNavigationState.searchQuery = value)}
			onSelectNode={selectNode}
			onFocusComplete={() => (libraryNavigationState.focusNodeId = null)}
			onViewChange={(nextView) => (libraryNavigationState.view = nextView)}
			onRescanPluginConfigs={() => void rescanSelectedPluginConfigs()}
			onRescanInstall={() => rescanSelectedInstall()}
			onSyncGit={() => void syncSelectedPluginGit()}
			onPluginAction={runSelectedPluginAction}
			onOpenTargetConfig={openTargetConfigDialog}
			onOpenTargetIssueDetails={openTargetIssueDetails}
			onOpenInstallDialog={openRemotePluginConfigure}
			onOpenInstallPath={openInstallPath}
			onSelectPlugin={(pluginId) => selectNode(`plugin:${pluginId}`)}
			onHconfigEvent={(event) => {
				const installLabel = selectedInstall?.label ?? 'Houdini install';
				recordActivity({
					kind: 'hconfig',
					status: event.status,
					title:
						event.status === 'success'
							? `Hconfig execution complete for ${installLabel}`
							: event.status === 'cancelled'
								? `Hconfig execution cancelled for ${installLabel}`
								: `Hconfig execution failed for ${installLabel}`,
					detail: event.detail
				});
			}}
		/>
	</main>
	<ActivationDialogs
		{installDialogOpen}
		{installPlugin}
		{installVersionOptions}
		{activationInstalls}
		{activationTargets}
		remoteSourceOptions={installRemoteSourceOptions}
		hpmPluginDestination={installHpmPluginDestination}
		{installState}
		{installMessage}
		{issuesDialogOpen}
		{updatesDialogOpen}
		{issueItems}
		{pluginUpdateItems}
		{pinnedPluginUpdateItems}
		{issueConfigOptions}
		{issueCheckerFilterId}
		{groupIssueBuilds}
		{isScanActive}
		{targetIssueDetails}
		{pluginActionState}
		onCloseInstall={closeInstallDialog}
		onCancelInstall={cancelInstall}
		onInstall={(request, options) => void installSelectedPlugin(request, options)}
		onCloseIssues={closeIssuesDialog}
		onCloseUpdates={closeUpdatesDialog}
		onKeepCurrentUpdate={keepCurrentPluginVersion}
		onUnpinUpdate={unpinPluginVersion}
		onSelectUpdate={selectPluginUpdate}
		onFilterChange={handleIssueFilterChange}
		onGroupBuildsChange={handleGroupIssueBuildsChange}
		onSelectIssue={selectIssue}
		onCloseTargetIssue={closeTargetIssueDetails}
		onOpenTargetConfig={handleOpenTargetConfig}
		onOpenTargetEditor={handleOpenTargetEditor}
	/>
</div>

<style>
	.page-shell {
		display: flex;
		height: 100dvh;
		min-height: 0;
		flex-direction: column;
		overflow: hidden;
	}

	:global(.app-shell.has-activity-footer) .page-shell {
		height: calc(100dvh - var(--activity-footer-height));
	}

	.page-main {
		display: flex;
		min-height: 0;
		flex: 1;
		width: 100%;
		flex-direction: column;
	}

	:global {
		nav a {
			padding: 8px 0;
			color: var(--text-dim);
			font-size: 12px;
			text-decoration: none;
		}

		nav a:hover,
		nav a.active {
			color: var(--text);
		}

		nav a.active {
			border-bottom: 2px solid #e46e58;
		}

		.topbar-status {
			display: flex;
			align-items: center;
			gap: 8px;
			color: var(--text-muted);
			font-family: 'Cascadia Code', 'Courier New', monospace;
			font-size: 12px;
			letter-spacing: 0.04em;
			text-transform: uppercase;
		}

		.topbar-status span {
			width: 7px;
			height: 7px;
			border-radius: 50%;
			background: #399b82;
			box-shadow: 0 0 0 4px rgba(57, 155, 130, 0.12);
		}

		.topbar-status span.status-error {
			background: #df6d58;
			box-shadow: 0 0 0 4px rgba(223, 109, 88, 0.12);
		}
	}
</style>
