<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		ArrowLeft,
		ArrowRight,
		Check,
		Cog,
		Copy,
		Filter,
		FileCheck2,
		LoaderCircle,
		MoveRight,
		RefreshCw,
		Search,
		Square,
		X
	} from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import type { ActivationTarget } from '#lib/activation-map/types.ts';
	import type {
		HoudiniInstall,
		HoudiniPluginMigrationRequest,
		PluginRecord
	} from '#lib/houdini/types.ts';
	import { runHoudiniPluginAction } from '#lib/houdini/client.ts';
	import {
		migrateNavigationState,
		persistMigrateNavigationState
	} from '#lib/library-state.svelte.ts';
	import { highlightJsonTokens } from '#lib/live-json-editor/config-editor.ts';

	type MigrationState = 'idle' | 'working' | 'success' | 'error';
	type MigrationMode = 'copy' | 'move';

	let {
		plugins,
		installs,
		targets,
		migrationState,
		message,
		onClose,
		onMigrate,
		onRefresh
	}: {
		plugins: PluginRecord[];
		installs: HoudiniInstall[];
		targets: ActivationTarget[];
		migrationState: MigrationState;
		message: string;
		onClose: () => void;
		onMigrate: (request: HoudiniPluginMigrationRequest) => void;
		onRefresh: () => void | Promise<void>;
	} = $props();

	let selectedPluginIds = $state<string[]>(migrateNavigationState.selectedPluginIds);
	let selectedSourceInstallIds = $state<Record<string, string>>(
		migrateNavigationState.selectedSourceInstallIds
	);
	let selectedDestinationInstallIds = $state<string[]>(
		migrateNavigationState.selectedDestinationInstallIds
	);
	let activePluginId = $state(migrateNavigationState.activePluginId);
	let pluginDestinationInstallIds = $state<Record<string, string[]>>(
		migrateNavigationState.pluginDestinationInstallIds
	);
	let pluginModes = $state<Record<string, MigrationMode>>(migrateNavigationState.pluginModes);
	let sourceInstallFilterIds = $state<string[] | null>(
		migrateNavigationState.sourceInstallFilterIds
	);
	let pluginQuery = $state(migrateNavigationState.pluginQuery);
	let showEnabledOnly = $state(migrateNavigationState.showEnabledOnly);
	let browseMode = $state<'sources-first' | 'plugins-first'>(migrateNavigationState.browseMode);
	let previewPluginId = $state(migrateNavigationState.previewPluginId);
	let previewInstallId = $state(migrateNavigationState.previewInstallId);
	let previewHeight = $state(migrateNavigationState.previewHeight);
	let previewConfig = $state<Record<string, unknown> | null>(null);
	let previewLoading = $state(false);
	let previewError = $state('');
	let previewOpenLoading = $state(false);
	let destinationRefreshLoading = $state(false);
	let previewController: AbortController | null = null;
	let previewResizeDragging = $state(false);
	let previewResizeStartY = 0;
	let previewResizeStartHeight = 190;
	let previewResizeLastPointerDownAt = 0;

	function persistMigratePageState() {
		migrateNavigationState.browseMode = browseMode;
		migrateNavigationState.selectedPluginIds = [...selectedPluginIds];
		migrateNavigationState.selectedSourceInstallIds = { ...selectedSourceInstallIds };
		migrateNavigationState.selectedDestinationInstallIds = [...selectedDestinationInstallIds];
		migrateNavigationState.activePluginId = activePluginId;
		migrateNavigationState.pluginDestinationInstallIds = {};
		for (const pluginId of Object.keys(pluginDestinationInstallIds)) {
			migrateNavigationState.pluginDestinationInstallIds[pluginId] = [
				...pluginDestinationInstallIds[pluginId]
			];
		}
		migrateNavigationState.pluginModes = { ...pluginModes };
		migrateNavigationState.sourceInstallFilterIds = sourceInstallFilterIds
			? [...sourceInstallFilterIds]
			: null;
		migrateNavigationState.pluginQuery = pluginQuery;
		migrateNavigationState.showEnabledOnly = showEnabledOnly;
		migrateNavigationState.previewPluginId = previewPluginId;
		migrateNavigationState.previewInstallId = previewInstallId;
		migrateNavigationState.previewHeight = previewHeight;
	}

	function saveNavigation() {
		const pluginDestinationSnapshot: Record<string, string[]> = {};
		for (const pluginId of Object.keys(pluginDestinationInstallIds)) {
			pluginDestinationSnapshot[pluginId] = [...pluginDestinationInstallIds[pluginId]];
		}
		persistMigrateNavigationState({
			browseMode,
			selectedPluginIds: [...selectedPluginIds],
			selectedSourceInstallIds: { ...selectedSourceInstallIds },
			selectedDestinationInstallIds: [...selectedDestinationInstallIds],
			activePluginId,
			pluginDestinationInstallIds: pluginDestinationSnapshot,
			pluginModes: { ...pluginModes },
			sourceInstallFilterIds: sourceInstallFilterIds ? [...sourceInstallFilterIds] : null,
			pluginQuery,
			showEnabledOnly,
			previewPluginId,
			previewInstallId,
			previewHeight,
			migrationState: migrateNavigationState.migrationState,
			migrationMessage: migrateNavigationState.migrationMessage
		});
	}
	$effect(saveNavigation);

	onDestroy(persistMigratePageState);

	onMount(() => {
		if (previewPluginId && previewInstallId) {
			void loadConfigPreview(previewPluginId, previewInstallId);
		}
	});

	let migrationInstalls = $derived.by(() => {
		const grouped: HoudiniInstall[] = [];
		for (const install of installs) {
			const existing = grouped.find((candidate) => candidate.version === install.version);
			if (!existing) {
				grouped.push(install);
			} else if (Number(install.build) > Number(existing.build)) {
				grouped[grouped.indexOf(existing)] = install;
			}
		}
		return grouped;
	});

	function shortHoudiniVersion(installId: string) {
		const install = migrationInstalls.find((candidate) => candidate.id === installId);
		if (!install?.version) return '';
		return install.version.split('.').slice(0, 2).join('.');
	}

	function houdiniVersionChip(installId: string) {
		const version = shortHoudiniVersion(installId);
		return version ? `H${version}` : '';
	}

	function selectPluginSetup(pluginId: string) {
		if (browseMode !== 'plugins-first') return;
		const sourceInstall = configuredInstallsForPlugin(pluginId)[0];
		if (!sourceInstall) return;
		if (!selectedPluginIds.includes(pluginId)) {
			togglePlugin(pluginId, true);
		}
		activePluginId = pluginId;
		const sourceInstallId = selectedSourceInstallIds[pluginId] ?? sourceInstall.id;
		selectedSourceInstallIds = { ...selectedSourceInstallIds, [pluginId]: sourceInstallId };
		void loadConfigPreview(pluginId, sourceInstallId);
	}

	function deselectPluginSetup(pluginId: string) {
		if (setupPluginId !== pluginId) return;
		activePluginId = '';
		clearPreview();
	}

	let sourceInstallChoices = $derived(migrationInstalls);
	let selectableSourceInstallIds = $derived(sourceInstallChoices.map((install) => install.id));
	let activeSourceInstallFilterIds = $derived(sourceInstallFilterIds ?? selectableSourceInstallIds);
	let migratablePlugins = $derived(
		plugins.filter(
			(plugin: PluginRecord) => plugin.origin !== 'install' && plugin.origin !== 'site'
		)
	);
	let visiblePlugins = $derived.by(() => {
		const query = pluginQuery.trim().toLowerCase();
		let filteredPlugins = showEnabledOnly
			? migratablePlugins.filter((plugin: PluginRecord) => selectedPluginIds.includes(plugin.id))
			: migratablePlugins;
		return query
			? filteredPlugins.filter((plugin: PluginRecord) =>
					[plugin.name, plugin.id, plugin.packageFile].some((value) =>
						value.toLowerCase().includes(query)
					)
				)
			: filteredPlugins;
	});
	let allSourceInstallsSelected = $derived(
		selectableSourceInstallIds.length > 0 &&
			selectableSourceInstallIds.every((installId) =>
				activeSourceInstallFilterIds.includes(installId)
			)
	);
	let visibleAvailablePlugins = $derived(
		visiblePlugins.filter((plugin: PluginRecord) => sourceInstallsForPlugin(plugin.id).length > 0)
	);
	let allAvailableSelected = $derived(
		visibleAvailablePlugins.length > 0 &&
			visibleAvailablePlugins.every((plugin: PluginRecord) => selectedPluginIds.includes(plugin.id))
	);
	let selectedAvailablePluginIds = $derived(
		selectedPluginIds.filter((pluginId) => Boolean(sourceInstallForPlugin(pluginId)))
	);
	let selectedPlugins = $derived(
		selectedAvailablePluginIds
			.map((pluginId) => migratablePlugins.find((plugin) => plugin.id === pluginId))
			.filter((plugin): plugin is PluginRecord => Boolean(plugin))
	);
	let migrationStatusItems = $derived(
		selectedPlugins.map((plugin) => {
			const sourceInstallId = sourceInstallForPlugin(plugin.id);
			const destinationIds =
				browseMode === 'plugins-first'
					? (pluginDestinationInstallIds[plugin.id] ?? [])
					: selectedDestinationInstallIds;
			return {
				plugin,
				sourceInstallId,
				destinationIds
			};
		})
	);
	let setupPluginId = $derived(
		browseMode === 'plugins-first' && selectedPluginIds.includes(activePluginId)
			? activePluginId
			: ''
	);
	let actionPlugins = $derived(
		browseMode === 'plugins-first'
			? setupPluginId
				? selectedPlugins.filter((plugin) => plugin.id === setupPluginId)
				: []
			: selectedPlugins
	);
	let previewPlugin = $derived(
		migratablePlugins.find((plugin: PluginRecord) => plugin.id === previewPluginId) ?? null
	);
	let previewInstall = $derived(
		migrationInstalls.find((install: HoudiniInstall) => install.id === previewInstallId) ?? null
	);
	let configPaths = $state<Record<string, string>>({});
	function sourceFiles(pluginId: string, installId: string) {
		return targets.filter(
			(t) =>
				t.pluginId === pluginId &&
				t.installId === installId &&
				!!t.packagePath &&
				t.origin === 'user'
		);
	}
	function sourceFile(pluginId: string, installId: string) {
		const files = sourceFiles(pluginId, installId);
		return files.length === 1
			? files[0]
			: files.find((t) => t.packagePath === configPaths[pluginId + '|' + installId]);
	}
	let previewFiles = $derived(sourceFiles(previewPluginId, previewInstallId));
	let previewFile = $derived(sourceFile(previewPluginId, previewInstallId));
	let previewSourceOptions = $derived(
		previewPluginId
			? browseMode === 'plugins-first'
				? configuredInstallsForPlugin(previewPluginId)
				: sourceInstallsForPlugin(previewPluginId)
			: []
	);
	let pluginFirstPluginId = $derived(browseMode === 'plugins-first' ? setupPluginId : '');
	let pluginFirstSourceOptions = $derived(
		pluginFirstPluginId ? configuredInstallsForPlugin(pluginFirstPluginId) : []
	);
	let pluginFirstSourceId = $derived(
		pluginFirstPluginId ? sourceInstallForPlugin(pluginFirstPluginId) : ''
	);
	let activeDestinationIds = $derived(
		browseMode === 'plugins-first'
			? (pluginDestinationInstallIds[setupPluginId] ?? [])
			: selectedDestinationInstallIds
	);
	let destinationAnimationKey = $derived(
		browseMode === 'plugins-first'
			? `plugin:${setupPluginId}`
			: `plugins:${selectedPluginIds.join('|')}`
	);
	let destinationSetupAvailable = $derived(
		selectedAvailablePluginIds.length > 0 &&
			(browseMode === 'sources-first' || Boolean(setupPluginId))
	);
	let availableDestinationInstalls = $derived(
		migrationInstalls.filter(
			(install: HoudiniInstall) =>
				browseMode !== 'plugins-first' || install.id !== pluginFirstSourceId
		)
	);
	let allDestinationsSelected = $derived(
		availableDestinationInstalls.length > 0 &&
			availableDestinationInstalls.every((install: HoudiniInstall) =>
				activeDestinationIds.includes(install.id)
			)
	);
	let destinationConflicts = $derived.by(() =>
		selectedPlugins.reduce((count, plugin) => {
			const sourceId = sourceInstallForPlugin(plugin.id);
			if (!sourceId) return count;
			const destinationIds =
				browseMode === 'plugins-first'
					? (pluginDestinationInstallIds[plugin.id] ?? [])
					: selectedDestinationInstallIds;
			return count + destinationIds.filter((destinationId) => destinationId === sourceId).length;
		}, 0)
	);
	let canMigrate = $derived(
		migrationState !== 'working' &&
			selectedAvailablePluginIds.length > 0 &&
			(browseMode === 'plugins-first'
				? selectedAvailablePluginIds.every(
						(pluginId) => (pluginDestinationInstallIds[pluginId] ?? []).length > 0
					)
				: selectedDestinationInstallIds.length > 0) &&
			destinationConflicts === 0 &&
			selectedAvailablePluginIds.every((id) => !!sourceFile(id, sourceInstallForPlugin(id) ?? ''))
	);

	function configuredInstallsForPlugin(pluginId: string) {
		return migrationInstalls.filter((install: HoudiniInstall) =>
			targets.some(
				(target: ActivationTarget) =>
					target.pluginId === pluginId &&
					target.installId === install.id &&
					Boolean(target.packagePath) &&
					target.origin === 'user'
			)
		);
	}

	function sourceInstallsForPlugin(pluginId: string) {
		return configuredInstallsForPlugin(pluginId).filter((install: HoudiniInstall) =>
			activeSourceInstallFilterIds.includes(install.id)
		);
	}

	function sourceInstallForPlugin(pluginId: string) {
		const sourceOptions =
			browseMode === 'plugins-first'
				? configuredInstallsForPlugin(pluginId)
				: sourceInstallsForPlugin(pluginId);
		return (
			sourceOptions.find((install) => install.id === selectedSourceInstallIds[pluginId])?.id ??
			sourceOptions[0]?.id
		);
	}

	function refreshPreviewFromSelection() {
		const pluginId = selectedAvailablePluginIds[0];
		if (!pluginId) {
			clearPreview();
			return;
		}
		const installId = sourceInstallForPlugin(pluginId);
		if (!installId) {
			clearPreview();
			return;
		}
		void loadConfigPreview(pluginId, installId);
	}

	function clearPreview() {
		previewController?.abort();
		previewController = null;
		previewPluginId = '';
		previewInstallId = '';
		previewConfig = null;
		previewLoading = false;
		previewError = '';
	}

	function previewResizeMaxHeight() {
		if (typeof window === 'undefined') return 520;
		const page = document.querySelector('.migrator-page') as HTMLElement | null;
		const flow = document.querySelector('.migrator-flow') as HTMLElement | null;
		const header = document.querySelector('.migrator-header') as HTMLElement | null;
		const warning = document.querySelector('.migrator-warning') as HTMLElement | null;
		const resizer = document.querySelector('.preview-resizer') as HTMLElement | null;
		const fixedHeight =
			(header?.offsetHeight ?? 86) +
			(warning?.offsetHeight ?? 44) +
			(resizer?.offsetHeight ?? 10) +
			12;
		const flowMinHeight = flow ? parseFloat(window.getComputedStyle(flow).minHeight) || 300 : 300;
		const availableHeight =
			(page?.clientHeight ?? window.innerHeight) - fixedHeight - flowMinHeight;
		return Math.max(150, Math.round(availableHeight));
	}

	function clampPreviewHeight(height: number) {
		return Math.min(previewResizeMaxHeight(), Math.max(150, Math.round(height)));
	}

	function beginPreviewResize(event: PointerEvent) {
		if (event.button !== 0) return;
		const now = typeof performance === 'undefined' ? Date.now() : performance.now();
		if (previewResizeLastPointerDownAt > 0 && now - previewResizeLastPointerDownAt <= 450) {
			resetPreviewHeight();
			previewResizeLastPointerDownAt = 0;
		} else {
			previewResizeLastPointerDownAt = now;
		}
		previewResizeDragging = true;
		previewResizeStartY = event.clientY;
		previewResizeStartHeight = previewHeight;
		(event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
	}

	function movePreviewResize(event: PointerEvent) {
		if (!previewResizeDragging) return;
		previewHeight = clampPreviewHeight(
			previewResizeStartHeight - (event.clientY - previewResizeStartY)
		);
	}

	function endPreviewResize(event: PointerEvent) {
		previewResizeDragging = false;
		const handle = event.currentTarget as HTMLDivElement;
		if (handle.hasPointerCapture(event.pointerId)) {
			handle.releasePointerCapture(event.pointerId);
		}
		persistMigratePageState();
	}

	function resizePreviewWithKeyboard(event: KeyboardEvent) {
		let nextHeight = previewHeight;
		if (event.key === 'ArrowUp') nextHeight += 12;
		else if (event.key === 'ArrowDown') nextHeight -= 12;
		else if (event.key === 'Home') nextHeight = 150;
		else if (event.key === 'End') nextHeight = previewResizeMaxHeight();
		else return;
		event.preventDefault();
		previewHeight = clampPreviewHeight(nextHeight);
		persistMigratePageState();
	}

	function resetPreviewHeight() {
		previewHeight = 190;
		persistMigratePageState();
	}

	async function loadConfigPreview(pluginId: string, installId: string) {
		previewController?.abort();
		const controller = new AbortController();
		previewController = controller;
		previewPluginId = pluginId;
		previewInstallId = installId;
		previewConfig = null;
		const packagePath = sourceFile(pluginId, installId)?.packagePath;
		if (!packagePath) {
			previewLoading = false;
			previewError = 'Choose the source config to preview and migrate.';
			return;
		}
		previewLoading = true;
		previewError = '';
		try {
			const result = await runHoudiniPluginAction(
				{ action: 'get-config', pluginId, installId, packagePath },
				controller.signal
			);
			if (controller.signal.aborted) return;
			previewConfig = result.config ?? null;
		} catch (error) {
			if (controller.signal.aborted) return;
			previewError = error instanceof Error ? error.message : 'Unable to load this package config.';
		} finally {
			if (!controller.signal.aborted) previewLoading = false;
		}
	}

	async function openPreviewConfig() {
		if (!previewPlugin || !previewInstallId || !previewFile?.packagePath || previewOpenLoading)
			return;
		previewOpenLoading = true;
		try {
			await runHoudiniPluginAction({
				action: 'open-config',
				packagePath: previewFile.packagePath,
				pluginId: previewPlugin.id,
				installId: previewInstallId
			});
		} finally {
			previewOpenLoading = false;
		}
	}

	async function refreshDestinationTargets() {
		if (destinationRefreshLoading) return;
		destinationRefreshLoading = true;
		try {
			await onRefresh();
		} finally {
			destinationRefreshLoading = false;
		}
	}

	function destinationHasExistingConfig(installId: string) {
		return selectedAvailablePluginIds.some((pluginId) =>
			targets.some(
				(target) =>
					target.pluginId === pluginId &&
					target.installId === installId &&
					target.status !== 'missing'
			)
		);
	}

	function toggleSourceInstall(installId: string, checked: boolean) {
		const next = new SvelteSet(activeSourceInstallFilterIds);
		if (checked) next.add(installId);
		else next.delete(installId);
		sourceInstallFilterIds = [...next];
		refreshPreviewFromSelection();
	}

	function setAllSourceInstalls(selected: boolean) {
		sourceInstallFilterIds = selected ? [...selectableSourceInstallIds] : [];
		refreshPreviewFromSelection();
	}

	function togglePlugin(pluginId: string, checked: boolean) {
		const sourceInstall =
			browseMode === 'plugins-first'
				? configuredInstallsForPlugin(pluginId)[0]
				: sourceInstallsForPlugin(pluginId)[0];
		if (!sourceInstall) return;
		if (browseMode === 'plugins-first') {
			selectedPluginIds = checked
				? [...new Set([...selectedPluginIds, pluginId])]
				: selectedPluginIds.filter((id) => id !== pluginId);
			selectedSourceInstallIds = checked
				? {
						...selectedSourceInstallIds,
						[pluginId]: selectedSourceInstallIds[pluginId] ?? sourceInstall.id
					}
				: Object.fromEntries(
						Object.entries(selectedSourceInstallIds).filter(([id]) => id !== pluginId)
					);
			pluginModes = checked
				? { ...pluginModes, [pluginId]: pluginModes[pluginId] ?? 'copy' }
				: Object.fromEntries(Object.entries(pluginModes).filter(([id]) => id !== pluginId));
			if (checked && !pluginDestinationInstallIds[pluginId]) {
				const defaultDestination = migrationInstalls.find(
					(install: HoudiniInstall) =>
						install.id !== (selectedSourceInstallIds[pluginId] ?? sourceInstall.id)
				);
				pluginDestinationInstallIds = {
					...pluginDestinationInstallIds,
					[pluginId]: defaultDestination ? [defaultDestination.id] : []
				};
			}
			if (!checked) {
				pluginDestinationInstallIds = Object.fromEntries(
					Object.entries(pluginDestinationInstallIds).filter(([id]) => id !== pluginId)
				);
			}
		} else {
			selectedPluginIds = checked
				? [...new Set([...selectedPluginIds, pluginId])]
				: selectedPluginIds.filter((id) => id !== pluginId);
			selectedSourceInstallIds = checked
				? { ...selectedSourceInstallIds, [pluginId]: sourceInstall.id }
				: Object.fromEntries(
						Object.entries(selectedSourceInstallIds).filter(([id]) => id !== pluginId)
					);
			pluginModes = checked
				? { ...pluginModes, [pluginId]: pluginModes[pluginId] ?? 'copy' }
				: Object.fromEntries(Object.entries(pluginModes).filter(([id]) => id !== pluginId));
		}
		if (checked) {
			if (browseMode === 'sources-first') {
				void loadConfigPreview(pluginId, sourceInstall.id);
				if (!selectedDestinationInstallIds.length) {
					const defaultDestination = migrationInstalls.find(
						(install: HoudiniInstall) => install.id !== sourceInstall.id
					);
					if (defaultDestination) selectedDestinationInstallIds = [defaultDestination.id];
				}
			}
		} else {
			if (browseMode === 'sources-first') {
				refreshPreviewFromSelection();
			}
		}
	}

	function selectPluginSource(pluginId: string, sourceInstallId: string) {
		selectedSourceInstallIds = { ...selectedSourceInstallIds, [pluginId]: sourceInstallId };
		previewPluginId = pluginId;
		void loadConfigPreview(pluginId, sourceInstallId);
	}

	function selectPluginFirstSource(pluginId: string, sourceInstallId: string) {
		activePluginId = pluginId;
		selectedSourceInstallIds = { ...selectedSourceInstallIds, [pluginId]: sourceInstallId };
		pluginDestinationInstallIds = {
			...pluginDestinationInstallIds,
			[pluginId]: (pluginDestinationInstallIds[pluginId] ?? []).filter(
				(destinationId) => destinationId !== sourceInstallId
			)
		};
		void loadConfigPreview(pluginId, sourceInstallId);
	}

	function setPluginMode(pluginId: string, mode: MigrationMode) {
		pluginModes = { ...pluginModes, [pluginId]: mode };
	}

	function setAllAvailablePlugins(selected: boolean) {
		const visibleIds = new Set(visibleAvailablePlugins.map((plugin) => plugin.id));
		if (selected) {
			selectedPluginIds = [...new Set([...selectedPluginIds, ...visibleIds])];
			selectedSourceInstallIds = {
				...selectedSourceInstallIds,
				...Object.fromEntries(
					visibleAvailablePlugins.map((plugin: PluginRecord) => [
						plugin.id,
						sourceInstallsForPlugin(plugin.id)[0].id
					])
				)
			};
			pluginModes = {
				...pluginModes,
				...Object.fromEntries(
					visibleAvailablePlugins.map((plugin: PluginRecord) => [
						plugin.id,
						pluginModes[plugin.id] ?? 'copy'
					])
				)
			};
			if (!selectedDestinationInstallIds.length) {
				const firstSource = visibleAvailablePlugins
					.map((plugin: PluginRecord) => sourceInstallsForPlugin(plugin.id)[0])
					.find((install) => Boolean(install));
				const defaultDestination = migrationInstalls.find(
					(install: HoudiniInstall) => install.id !== firstSource?.id
				);
				if (defaultDestination) selectedDestinationInstallIds = [defaultDestination.id];
			}
		} else {
			selectedPluginIds = selectedPluginIds.filter((pluginId) => !visibleIds.has(pluginId));
			selectedSourceInstallIds = Object.fromEntries(
				Object.entries(selectedSourceInstallIds).filter(([pluginId]) => !visibleIds.has(pluginId))
			);
			pluginModes = Object.fromEntries(
				Object.entries(pluginModes).filter(([pluginId]) => !visibleIds.has(pluginId))
			);
		}
		refreshPreviewFromSelection();
	}

	function clearAllPlugins() {
		selectedPluginIds = [];
		selectedSourceInstallIds = {};
		pluginModes = {};
		activePluginId = '';
		pluginDestinationInstallIds = {};
		clearPreview();
	}

	function toggleDestination(installId: string, checked: boolean) {
		if (browseMode === 'plugins-first' && installId === pluginFirstSourceId) return;
		if (browseMode === 'plugins-first') {
			if (!setupPluginId) return;
			const current = pluginDestinationInstallIds[setupPluginId] ?? [];
			pluginDestinationInstallIds = {
				...pluginDestinationInstallIds,
				[setupPluginId]: checked
					? [...new Set([...current, installId])]
					: current.filter((id) => id !== installId)
			};
		} else {
			selectedDestinationInstallIds = checked
				? [...new Set([...selectedDestinationInstallIds, installId])]
				: selectedDestinationInstallIds.filter((id) => id !== installId);
		}
	}

	function setAllDestinations(selected: boolean) {
		const ids = migrationInstalls
			.filter((install) => browseMode !== 'plugins-first' || install.id !== pluginFirstSourceId)
			.map((install) => install.id);
		if (browseMode === 'plugins-first') {
			if (!setupPluginId) return;
			pluginDestinationInstallIds = {
				...pluginDestinationInstallIds,
				[setupPluginId]: selected ? ids : []
			};
		} else {
			selectedDestinationInstallIds = selected ? ids : [];
		}
	}

	function submitMigration() {
		if (!canMigrate) return;
		onMigrate({
			action: 'migrate-configs',
			destinationInstallId:
				browseMode === 'plugins-first'
					? (pluginDestinationInstallIds[selectedAvailablePluginIds[0] ?? '']?.[0] ??
						selectedDestinationInstallIds[0])
					: selectedDestinationInstallIds[0],
			sources: selectedAvailablePluginIds.map((pluginId) => ({
				pluginId,
				sourceInstallId: sourceInstallForPlugin(pluginId) as string,
				packagePath:
					sourceFile(pluginId, sourceInstallForPlugin(pluginId) ?? '')?.packagePath ?? undefined,
				mode: pluginModes[pluginId] ?? 'copy',
				destinationInstallIds:
					browseMode === 'plugins-first'
						? [...(pluginDestinationInstallIds[pluginId] ?? [])]
						: [...selectedDestinationInstallIds]
			}))
		});
	}
</script>

<section
	class="migrator-page"
	aria-labelledby="plugin-migrator-title"
	aria-busy={migrationState === 'working'}
>
	<header class="migrator-header">
		<div class="header-copy">
			<button
				type="button"
				class="back-button"
				disabled={migrationState === 'working'}
				onclick={onClose}
			>
				<ArrowLeft size={16} strokeWidth={1.8} aria-hidden="true" />
				Library
			</button>
			<div>
				<p class="migrator-eyebrow">Plugin maintenance</p>
				<h1 id="plugin-migrator-title">Plugin Migrator</h1>
				<p id="plugin-migrator-description">
					Move or copy package configs between Houdini installs.
				</p>
			</div>
			<div class="browse-mode" role="radiogroup" aria-label="Migration search order">
				<span>Start from</span>
				<div class="browse-options">
					<button
						type="button"
						class={{ active: browseMode === 'sources-first' }}
						role="radio"
						aria-checked={browseMode === 'sources-first'}
						onclick={() => (browseMode = 'sources-first')}
					>
						Houdini installs
					</button>
					<button
						type="button"
						class={{ active: browseMode === 'plugins-first' }}
						role="radio"
						aria-checked={browseMode === 'plugins-first'}
						onclick={() => (browseMode = 'plugins-first')}
					>
						Plugins
					</button>
				</div>
			</div>
		</div>
		<div class="header-actions">
			<button type="button" class="primary-action" disabled={!canMigrate} onclick={submitMigration}>
				{#if selectedPlugins.some((plugin) => (pluginModes[plugin.id] ?? 'copy') === 'move')}
					<MoveRight size={16} strokeWidth={1.8} aria-hidden="true" />
				{:else}
					<Copy size={16} strokeWidth={1.8} aria-hidden="true" />
				{/if}
				{migrationState === 'working'
					? 'Applying...'
					: selectedPlugins.some((plugin) => (pluginModes[plugin.id] ?? 'copy') === 'move')
						? 'Move or copy plugin configs'
						: 'Copy plugin configs'}
				<ArrowRight size={16} strokeWidth={1.8} aria-hidden="true" />
			</button>
		</div>
	</header>

	<div class={['migrator-flow', browseMode === 'plugins-first' ? 'plugin-first' : 'source-first']}>
		<section class="flow-column source-column" aria-labelledby="source-installs-heading">
			<header class="column-header">
				<div>
					<span class="step-number">{browseMode === 'plugins-first' ? '2' : '1'}</span>
					<h2 id="source-installs-heading">Possible source installs</h2>
				</div>
				{#if browseMode === 'sources-first'}
					<button
						type="button"
						class="selection-link"
						disabled={migrationState === 'working' || !selectableSourceInstallIds.length}
						onclick={() => setAllSourceInstalls(!allSourceInstallsSelected)}
					>
						{allSourceInstallsSelected ? 'Clear' : 'All'}
					</button>
				{/if}
			</header>
			<div
				class={[
					'install-options',
					{ 'guide-centered': browseMode === 'plugins-first' && !pluginFirstPluginId }
				]}
			>
				{#if browseMode === 'plugins-first'}
					{#if pluginFirstPluginId}
						{#key pluginFirstPluginId}
							{#each pluginFirstSourceOptions as install, index (install.id)}
								<label
									class="check-row toggle-card source-toggle-card source-plugin-card"
									style={`--source-card-delay: ${Math.min(index * 24, 96)}ms`}
								>
									<input
										type="radio"
										name="plugin-first-source"
										checked={sourceInstallForPlugin(pluginFirstPluginId) === install.id}
										disabled={migrationState === 'working'}
										onchange={() => selectPluginFirstSource(pluginFirstPluginId, install.id)}
									/>
									<span>
										<strong>{install.label}</strong>
										<small>{install.version} · {install.platform}</small>
									</span>
								</label>
							{:else}
								<p class="empty-copy">This plugin has no source config in the scanned installs.</p>
							{/each}
						{/key}
					{:else}
						<div class="flow-guide flow-guide-source" role="status">
							<span class="flow-guide-icon" aria-hidden="true">
								<Square size={18} strokeWidth={1.8} />
							</span>
							<div>
								<strong>Toggle a plugin card</strong>
								<p>Enable a plugin to reveal its possible source installs.</p>
							</div>
						</div>
					{/if}
				{:else}
					{#each sourceInstallChoices as install (install.id)}
						<label class="check-row">
							<input
								type="checkbox"
								checked={activeSourceInstallFilterIds.includes(install.id)}
								disabled={migrationState === 'working'}
								onchange={(event) =>
									toggleSourceInstall(
										install.id,
										(event.currentTarget as HTMLInputElement).checked
									)}
							/>
							<span>
								<strong>{install.label}</strong>
								<small>{install.version} · {install.platform}</small>
							</span>
						</label>
					{:else}
						<p class="empty-copy">No source installs available.</p>
					{/each}
				{/if}
			</div>
		</section>

		<section class="flow-column plugin-column" aria-labelledby="plugins-heading">
			<header class="column-header">
				<div>
					<span class="step-number">{browseMode === 'plugins-first' ? '1' : '2'}</span>
					<h2 id="plugins-heading">Plugins</h2>
				</div>
				{#if browseMode === 'sources-first'}
					<button
						type="button"
						class="selection-link"
						disabled={migrationState === 'working' || !visibleAvailablePlugins.length}
						onclick={() => setAllAvailablePlugins(!allAvailableSelected)}
					>
						{allAvailableSelected ? 'Clear all' : 'Select all'}
					</button>
				{:else}
					<button
						type="button"
						class="selection-link"
						disabled={migrationState === 'working' || selectedPluginIds.length === 0}
						onclick={clearAllPlugins}
					>
						Clear all
					</button>
				{/if}
			</header>
			<div class={['plugin-search', { 'filter-active': pluginQuery.trim().length > 0 }]}>
				<span class="sr-only">Filter plugins</span>
				<Search size={15} strokeWidth={1.8} aria-hidden="true" />
				<input
					bind:value={pluginQuery}
					type="search"
					aria-label="Filter plugins"
					placeholder="Filter plugins"
				/>
				{#if pluginQuery}
					<button
						type="button"
						class="clear-plugin-search"
						aria-label="Clear plugin filter"
						onclick={() => (pluginQuery = '')}
					>
						<X size={14} strokeWidth={2} aria-hidden="true" />
					</button>
				{/if}
				<button
					type="button"
					class={['enabled-filter-toggle', { active: showEnabledOnly }]}
					aria-pressed={showEnabledOnly}
					aria-label="Show only staged plugins"
					onclick={() => (showEnabledOnly = !showEnabledOnly)}
				>
					<Filter size={12} strokeWidth={2} aria-hidden="true" />
					Staged
				</button>
			</div>
			<div
				class="plugin-list"
				role="region"
				aria-label="Plugin cards"
				onpointerup={(event) => {
					if (
						browseMode === 'plugins-first' &&
						event.target === event.currentTarget &&
						activePluginId
					) {
						activePluginId = '';
						clearPreview();
					}
				}}
			>
				{#each visiblePlugins as plugin (plugin.id)}
					{@const sourceOptions =
						browseMode === 'plugins-first'
							? configuredInstallsForPlugin(plugin.id)
							: sourceInstallsForPlugin(plugin.id)}
					{@const available = sourceOptions.length > 0}
					{@const setupSourceId = sourceInstallForPlugin(plugin.id)}
					{@const setupDestinationIds =
						browseMode === 'plugins-first' ? (pluginDestinationInstallIds[plugin.id] ?? []) : []}
					<div
						class={[
							'plugin-row',
							{
								'plugin-unavailable': !available,
								'plugin-first-row': browseMode === 'plugins-first',
								'plugin-first-selected-row':
									browseMode === 'plugins-first' && setupPluginId === plugin.id
							}
						]}
						role="presentation"
					>
						{#if browseMode === 'plugins-first'}
							<button
								type="button"
								class={['plugin-card-toggle', { selected: selectedPluginIds.includes(plugin.id) }]}
								aria-pressed={selectedPluginIds.includes(plugin.id)}
								aria-label={`Toggle ${plugin.name}`}
								title="Stage"
								disabled={migrationState === 'working' || !available}
								onclick={() => {
									togglePlugin(plugin.id, !selectedPluginIds.includes(plugin.id));
									if (activePluginId === plugin.id) {
										activePluginId = '';
										clearPreview();
									}
								}}
							>
								<span class="plugin-card-checkbox" aria-hidden="true"></span>
							</button>
							<button
								type="button"
								class="plugin-card-main"
								aria-pressed={setupPluginId === plugin.id}
								aria-label={`${setupPluginId === plugin.id ? 'Deselect' : 'Select'} ${plugin.name}`}
								title="Select"
								disabled={migrationState === 'working' || !available}
								onclick={() => {
									if (setupPluginId === plugin.id) deselectPluginSetup(plugin.id);
									else selectPluginSetup(plugin.id);
								}}
							>
								<span class="plugin-row-copy">
									<strong>{plugin.name}</strong>
									<small>{plugin.packageFile}</small>
								</span>
								{#if selectedPluginIds.includes(plugin.id)}
									{#if selectedPluginIds.includes(plugin.id)}
										<span
											class="plugin-card-route"
											data-plugin-route={plugin.id}
											aria-hidden="true"
										>
											<span class="migration-source-chip">
												{houdiniVersionChip(setupSourceId) || '—'}
											</span>
											{#if (pluginModes[plugin.id] ?? 'copy') === 'move'}
												<MoveRight
													class="migration-action-icon"
													size={14}
													strokeWidth={2}
													aria-hidden="true"
												/>
											{:else}
												<Copy
													class="migration-action-icon"
													size={14}
													strokeWidth={2}
													aria-hidden="true"
												/>
											{/if}
											<span class="migration-target-grid">
												{#each setupDestinationIds as destinationId (destinationId)}
													<span class="migration-target-chip">
														{houdiniVersionChip(destinationId)}
													</span>
												{:else}
													<span class="migration-target-empty">—</span>
												{/each}
											</span>
										</span>
									{/if}
								{/if}
							</button>
						{:else}
							<label class="plugin-select">
								<input
									type="checkbox"
									checked={selectedPluginIds.includes(plugin.id)}
									disabled={migrationState === 'working' || !available}
									onchange={(event) =>
										togglePlugin(plugin.id, (event.currentTarget as HTMLInputElement).checked)}
								/>
								<span class="plugin-row-copy">
									<strong>{plugin.name}</strong>
									<small>{plugin.packageFile}</small>
								</span>
							</label>
						{/if}
						{#if available}
							{#if browseMode === 'sources-first'}
								<select
									class="plugin-source-select"
									aria-label={`Source install for ${plugin.name}`}
									value={sourceInstallForPlugin(plugin.id)}
									disabled={migrationState === 'working' || !selectedPluginIds.includes(plugin.id)}
									onchange={(event) =>
										selectPluginSource(plugin.id, (event.currentTarget as HTMLSelectElement).value)}
								>
									{#each sourceOptions as install (install.id)}
										<option value={install.id}>{install.label}</option>
									{/each}
								</select>
							{:else}
								<button
									type="button"
									class={['plugin-setup-button', { active: setupPluginId === plugin.id }]}
									aria-label={`${setupPluginId === plugin.id ? 'Deselect' : 'Select'} migration setup for ${plugin.name}`}
									title="Select"
									disabled={migrationState === 'working'}
									onclick={() => {
										if (setupPluginId === plugin.id) deselectPluginSetup(plugin.id);
										else selectPluginSetup(plugin.id);
									}}
								>
									<Cog size={16} strokeWidth={1.8} aria-hidden="true" />
								</button>
							{/if}
							{#if browseMode === 'sources-first'}
								<Check class="availability-icon" size={15} strokeWidth={2} aria-label="Available" />
							{/if}
						{:else}
							<small class="unavailable-label">Unavailable</small>
						{/if}
					</div>
				{:else}
					<p class="empty-copy">No plugins match this filter.</p>
				{/each}
			</div>
		</section>

		<section class="flow-column action-column" aria-labelledby="migration-action-heading">
			<header class="column-header">
				<div>
					<span class="step-number">3</span>
					<h2 id="migration-action-heading">Action</h2>
				</div>
			</header>
			<div class={['action-list', { 'guide-centered': actionPlugins.length === 0 }]}>
				{#each actionPlugins as plugin (plugin.id)}
					<div class="action-row">
						<strong>{plugin.name}</strong>
						<div
							class="mode-options"
							role="radiogroup"
							aria-label={`Migration action for ${plugin.name}`}
						>
							<button
								type="button"
								class={{ active: (pluginModes[plugin.id] ?? 'copy') === 'copy' }}
								role="radio"
								aria-checked={(pluginModes[plugin.id] ?? 'copy') === 'copy'}
								disabled={migrationState === 'working'}
								onclick={() => setPluginMode(plugin.id, 'copy')}
							>
								<Copy size={14} strokeWidth={1.8} aria-hidden="true" />
								Copy
							</button>
							<button
								type="button"
								class={{ active: (pluginModes[plugin.id] ?? 'copy') === 'move' }}
								role="radio"
								aria-checked={(pluginModes[plugin.id] ?? 'copy') === 'move'}
								disabled={migrationState === 'working'}
								onclick={() => setPluginMode(plugin.id, 'move')}
							>
								<MoveRight size={14} strokeWidth={1.8} aria-hidden="true" />
								Move
							</button>
						</div>
					</div>
				{:else}
					<div class="flow-guide flow-guide-action" role="status">
						<span class="flow-guide-icon" aria-hidden="true">
							<Cog size={18} strokeWidth={1.8} />
						</span>
						<div>
							<strong>Select a plugin gear</strong>
							<p>Enable a card, then use its gear to choose Copy or Move.</p>
						</div>
					</div>
				{/each}
			</div>
		</section>

		<section class="flow-column destination-column" aria-labelledby="destination-installs-heading">
			<header class="column-header">
				<div>
					<span class="step-number">4</span>
					<h2 id="destination-installs-heading">Destination targets</h2>
				</div>
				<div class="destination-header-actions">
					<button
						type="button"
						class="destination-refresh-button"
						aria-label="Refresh destination configs"
						title="Refresh destination configs"
						disabled={destinationRefreshLoading || migrationState === 'working'}
						onclick={() => void refreshDestinationTargets()}
					>
						<RefreshCw
							class={destinationRefreshLoading ? 'destination-refresh-spinner' : ''}
							size={14}
							strokeWidth={1.8}
							aria-hidden="true"
						/>
					</button>
					<button
						type="button"
						class="selection-link"
						disabled={migrationState === 'working' ||
							!destinationSetupAvailable ||
							!migrationInstalls.length}
						onclick={() => setAllDestinations(!allDestinationsSelected)}
					>
						{allDestinationsSelected ? 'Clear' : 'All'}
					</button>
				</div>
			</header>
			<div class={['install-options', { 'guide-centered': !destinationSetupAvailable }]}>
				{#if !destinationSetupAvailable}
					<div class="flow-guide flow-guide-destination" role="status">
						<span class="flow-guide-icon" aria-hidden="true">
							{#if selectedAvailablePluginIds.length === 0}
								<Square size={18} strokeWidth={1.8} />
							{:else}
								<Cog size={18} strokeWidth={1.8} />
							{/if}
						</span>
						<div>
							{#if selectedAvailablePluginIds.length === 0}
								<strong>Toggle a plugin card</strong>
								<p>Enable a plugin to reveal its possible destination targets.</p>
							{:else}
								<strong>Select a plugin gear</strong>
								<p>Choose a plugin gear to reveal its possible destination targets.</p>
							{/if}
						</div>
					</div>
				{:else}
					{#key destinationAnimationKey}
						{#each migrationInstalls as install, index (install.id)}
							<label
								class={[
									'check-row destination-row toggle-card destination-plugin-card',
									{
										'destination-disabled':
											browseMode === 'plugins-first' && install.id === pluginFirstSourceId
									}
								]}
								style={`--destination-card-delay: ${Math.min(index * 24, 96)}ms`}
								aria-disabled={browseMode === 'plugins-first' && install.id === pluginFirstSourceId}
							>
								<input
									type="checkbox"
									checked={activeDestinationIds.includes(install.id)}
									disabled={migrationState === 'working' ||
										(browseMode === 'plugins-first' && install.id === pluginFirstSourceId)}
									onchange={(event) =>
										toggleDestination(
											install.id,
											(event.currentTarget as HTMLInputElement).checked
										)}
								/>
								<span>
									<strong>{install.label}</strong>
									<small>{install.version} · {install.platform}</small>
								</span>
								{#if destinationRefreshLoading}
									<span
										class="existing-config-indicator"
										role="img"
										aria-label="Refreshing destination config"
										title="Refreshing destination config"
									>
										<LoaderCircle
											class="destination-config-refresh-spinner"
											size={16}
											strokeWidth={1.8}
											aria-hidden="true"
										/>
									</span>
								{:else if destinationHasExistingConfig(install.id)}
									<span
										class="existing-config-indicator"
										role="img"
										aria-label="Config already exists"
										title="Config already exists"
									>
										<FileCheck2 size={16} strokeWidth={1.8} aria-hidden="true" />
									</span>
								{/if}
							</label>
						{:else}
							<p class="empty-copy">No destination installs available.</p>
						{/each}
					{/key}
				{/if}
			</div>
		</section>
	</div>

	<div
		class={['preview-resizer', { dragging: previewResizeDragging }]}
		role="slider"
		aria-label="Resize config preview"
		aria-orientation="vertical"
		aria-valuemin="150"
		aria-valuemax={previewResizeMaxHeight()}
		aria-valuenow={previewHeight}
		aria-valuetext={`${previewHeight} pixels tall`}
		tabindex="0"
		onpointerdown={beginPreviewResize}
		onpointermove={movePreviewResize}
		onpointerup={endPreviewResize}
		onpointercancel={endPreviewResize}
		onlostpointercapture={() => (previewResizeDragging = false)}
		onkeydown={resizePreviewWithKeyboard}
	>
		<span aria-hidden="true"></span>
	</div>

	<section
		class="config-preview"
		aria-labelledby="config-preview-heading"
		style={`height: ${previewHeight}px`}
	>
		<header class="preview-header">
			{#if previewPlugin}
				<button
					type="button"
					class="preview-open-button"
					disabled={previewOpenLoading || !previewInstallId || !previewFile}
					onclick={openPreviewConfig}
				>
					{#if previewOpenLoading}
						<span class="preview-spinner" aria-hidden="true">
							<LoaderCircle size={14} strokeWidth={2} />
						</span>
					{:else}
						<ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
					{/if}
					Open config
				</button>
			{/if}
			<div class="preview-context">
				<p class="preview-eyebrow">Source config preview</p>
				<h2 id="config-preview-heading">
					{previewPlugin?.name ?? 'No plugin selected'}
				</h2>
			</div>
			{#if previewPlugin}
				{#if previewFiles.length > 1}
					<label class="preview-source">
						<span class="sr-only">Source package file</span>
						<select
							value={previewFile?.packagePath ?? ''}
							disabled={previewLoading || migrationState === 'working'}
							onchange={(event) => {
								configPaths[previewPluginId + '|' + previewInstallId] = event.currentTarget.value;
								void loadConfigPreview(previewPluginId, previewInstallId);
							}}
						>
							<option value="" disabled>Choose config</option>
							{#each previewFiles as file (file.packagePath)}<option
									value={file.packagePath}
									title={file.packagePath ?? ''}
									>{file.packageFile} · {file.resolvedVersion ?? file.status}</option
								>{/each}
						</select>
					</label>
				{/if}
				<label class="preview-source">
					<span class="sr-only">Preview source install</span>
					<select
						value={previewInstallId}
						disabled={previewLoading || !previewSourceOptions.length}
						onchange={(event) =>
							loadConfigPreview(previewPluginId, (event.currentTarget as HTMLSelectElement).value)}
					>
						{#each previewSourceOptions as install (install.id)}
							<option value={install.id}>{install.label}</option>
						{/each}
					</select>
				</label>
			{/if}
		</header>
		<div class="preview-layout">
			<div class="preview-body" aria-live="polite">
				{#if previewLoading}
					<p class="preview-placeholder">Loading package config...</p>
				{:else if previewError}
					<p class="preview-error" role="alert">{previewError}</p>
				{:else if previewConfig}
					<div class="preview-meta">
						<span>{previewInstall?.label ?? 'Selected source'}</span>
						<span>{previewFile?.packageFile ?? ''}</span>
					</div>
					{#if previewFile?.conditional}<p>
							Migration preserves the enable rule. Use Configure to change the builds it covers.
						</p>{/if}
					<pre
						class="preview-json">{#each highlightJsonTokens(JSON.stringify(previewConfig, null, 2)) as token, index (token.text + '-' + index)}<span
								class={token.className ?? ''}>{token.text}</span
							>{/each}</pre>
				{:else}
					<p class="preview-placeholder">
						Select a plugin and source install to inspect the config before migrating.
					</p>
				{/if}
			</div>
			<aside class="migration-status-pane" aria-label="Migration status">
				<header class="migration-status-header">
					<p class="preview-eyebrow">Migration status</p>
					<span
						>{migrationStatusItems.length} config{migrationStatusItems.length === 1
							? ''
							: 's'}</span
					>
				</header>
				<div class="migration-status-list">
					{#each migrationStatusItems as item (item.plugin.id)}
						<div class="migration-status-row">
							<div class="migration-status-row-header">
								<div>
									<strong>{item.plugin.name}</strong>
									<small>{item.plugin.packageFile}</small>
								</div>
								<span class="migration-status-icon" aria-live="polite">
									{#if migrationState === 'working'}
										<LoaderCircle class="preview-spinner" size={16} strokeWidth={2} />
									{:else if migrationState === 'success'}
										<Check size={16} strokeWidth={2} />
									{:else if migrationState === 'error'}
										<X size={16} strokeWidth={2} />
									{:else}
										<span class="status-pending-dot" aria-hidden="true"></span>
									{/if}
								</span>
							</div>
							<div class="migration-status-route">
								<span>{shortHoudiniVersion(item.sourceInstallId) || 'Source'}</span>
								<span aria-hidden="true">→</span>
								<span
									>{item.destinationIds
										.map((id) => shortHoudiniVersion(id))
										.filter(Boolean)
										.join(', ') || 'Destination'}</span
								>
							</div>
							<div
								class={[
									'migration-status-progress',
									{
										working: migrationState === 'working',
										success: migrationState === 'success',
										error: migrationState === 'error'
									}
								]}
								role="progressbar"
								aria-label={`${item.plugin.name} migration progress`}
								aria-valuemin="0"
								aria-valuemax="100"
								aria-valuenow={migrationState === 'success'
									? 100
									: migrationState === 'working'
										? 50
										: migrationState === 'error'
											? 100
											: 0}
							>
								<span
									style={`width: ${
										migrationState === 'success'
											? 100
											: migrationState === 'working'
												? 50
												: migrationState === 'error'
													? 100
													: 0
									}%`}
								></span>
							</div>
						</div>
					{:else}
						<p class="preview-placeholder status-empty">No staged configs.</p>
					{/each}
				</div>
			</aside>
		</div>
	</section>

	<div class="migrator-warning">
		<strong>Destination configs may be overwritten.</strong>
		<span>Moving removes the source package config only after every destination copy succeeds.</span
		>
	</div>

	{#if destinationConflicts > 0}
		<p class="migrator-message error-message" role="alert">
			A destination cannot match the source for a plugin. Remove the conflicting destination and try
			again.
		</p>
	{:else if message}
		<p
			class={[
				'migrator-message',
				{
					'error-message': migrationState === 'error',
					'success-message': migrationState === 'success'
				}
			]}
			role="status"
			aria-live="polite"
		>
			{message}
		</p>
	{/if}
</section>

<style>
	.migrator-page {
		display: flex;
		min-height: 0;
		height: 100%;
		flex-direction: column;
		color: var(--text);
	}

	.migrator-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
	}

	.migrator-header {
		box-sizing: border-box;
		flex: 0 0 auto;
		min-height: 86px;
		padding: 8px 0;
		border-bottom: 1px solid var(--line);
		position: relative;
		z-index: 2;
	}

	.header-copy {
		display: flex;
		align-items: center;
		gap: 24px;
	}

	.back-button,
	.primary-action,
	.selection-link,
	.mode-options button {
		font: inherit;
	}

	.back-button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 7px 9px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.035);
		color: var(--text-muted);
		cursor: pointer;
	}

	.back-button:hover:not(:disabled),
	.back-button:focus-visible {
		border-color: #7dc6ae;
		color: var(--text);
		outline: none;
	}

	.migrator-eyebrow {
		margin: 0 0 3px;
		color: #7dc6ae;
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}

	.migrator-header h1,
	.column-header h2 {
		margin: 0;
	}

	.migrator-header h1 {
		font-size: 20px;
		font-weight: 650;
	}

	.header-copy > div > p:last-child {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 12px;
	}

	.header-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.browse-mode {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 5px;
	}

	.browse-mode > span {
		align-self: flex-start;
		color: var(--text-dim);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.02em;
	}

	.browse-options {
		display: flex;
	}

	.browse-mode button {
		min-height: 36px;
		padding: 7px 10px;
		border: 1px solid var(--line-strong);
		background: rgba(255, 255, 255, 0.045);
		color: var(--text-muted);
		cursor: pointer;
		font: inherit;
		font-size: 13px;
		font-weight: 700;
	}

	.browse-mode button:first-of-type {
		border-radius: 5px 0 0 5px;
	}

	.browse-mode button:last-of-type {
		border-radius: 0 5px 5px 0;
	}

	.browse-mode button.active {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.16);
		color: #b1ebd6;
	}

	.migrator-flow {
		display: grid;
		min-height: 300px;
		flex: 1 1 auto;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		grid-template-rows: minmax(0, 1fr);
		gap: 12px;
		padding: 14px 0 0;
		overflow-x: auto;
		overflow-y: hidden;
	}

	.migrator-flow.plugin-first .plugin-column {
		order: 1;
	}

	.migrator-flow.plugin-first .source-column {
		order: 2;
	}

	.migrator-flow.source-first .source-column {
		order: 1;
	}

	.migrator-flow.source-first .plugin-column {
		order: 2;
	}

	.migrator-flow.plugin-first .action-column,
	.migrator-flow.source-first .action-column {
		order: 3;
	}

	.migrator-flow.plugin-first .destination-column,
	.migrator-flow.source-first .destination-column {
		order: 4;
	}

	.flow-column {
		position: relative;
		display: flex;
		min-width: 0;
		min-height: 0;
		flex-direction: column;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 7px;
		background: rgba(12, 19, 20, 0.42);
	}

	.column-header {
		display: flex;
		min-height: 32px;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 10px;
	}

	.column-header > div {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.step-number {
		display: grid;
		width: 22px;
		height: 22px;
		place-items: center;
		border: 1px solid rgba(125, 198, 174, 0.38);
		border-radius: 50%;
		background: rgba(57, 155, 130, 0.08);
		color: #9edac5;
		font-size: 12px;
		font-weight: 700;
	}

	.column-header h2 {
		font-size: 13px;
		font-weight: 650;
	}

	.selection-link {
		padding: 0;
		border: 0;
		background: transparent;
		color: #7dc6ae;
		cursor: pointer;
		font-size: 12px;
		font-weight: 700;
	}

	.selection-link:hover:not(:disabled),
	.selection-link:focus-visible {
		color: #b1ebd6;
		outline: none;
		text-decoration: underline;
	}

	.selection-link:disabled {
		cursor: default;
		opacity: 0.45;
	}

	.destination-header-actions {
		display: flex;
		align-items: center;
		gap: 5px;
	}

	.destination-refresh-button {
		display: grid;
		width: 28px;
		height: 28px;
		place-items: center;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.035);
		color: var(--text-muted);
		cursor: pointer;
		transition:
			border-color 140ms ease,
			background 140ms ease,
			color 140ms ease;
	}

	.destination-refresh-button:hover:not(:disabled),
	.destination-refresh-button:focus-visible:not(:disabled) {
		border-color: var(--accent-orange);
		background: color-mix(in srgb, var(--accent-orange) 14%, transparent);
		color: var(--text);
		outline: none;
	}

	.destination-refresh-button:disabled {
		cursor: wait;
		opacity: 0.55;
	}

	.destination-refresh-spinner {
		animation: destination-refresh-spin 700ms linear infinite;
		transform-box: fill-box;
		transform-origin: center;
	}

	.destination-config-refresh-spinner {
		animation: destination-refresh-spin 700ms linear infinite;
		transform-box: fill-box;
		transform-origin: center;
	}

	@keyframes destination-refresh-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.install-options,
	.plugin-list,
	.action-list {
		display: flex;
		min-height: 0;
		flex-direction: column;
		gap: 6px;
		overflow: auto;
		padding-right: 2px;
		perspective: 800px;
	}

	.install-options.guide-centered,
	.action-list.guide-centered {
		position: relative;
		display: grid;
		flex: 1 1 auto;
		height: 100%;
		place-items: center;
		padding-right: 0;
		overflow: hidden;
	}

	.check-row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 9px;
		min-height: 44px;
		padding: 7px 8px;
		border: 1px solid rgba(211, 232, 225, 0.08);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.025);
		cursor: pointer;
	}

	.check-row:hover {
		border-color: rgba(57, 155, 130, 0.45);
		background: rgba(57, 155, 130, 0.08);
	}

	.destination-disabled {
		cursor: not-allowed;
		opacity: 0.45;
	}

	.destination-disabled:hover {
		border-color: rgba(211, 232, 225, 0.08);
		background: rgba(255, 255, 255, 0.025);
	}

	.check-row input,
	.plugin-select input {
		position: relative;
		z-index: 2;
		accent-color: #399b82;
		flex: 0 0 auto;
	}

	.check-row span,
	.plugin-row-copy {
		position: relative;
		z-index: 3;
		display: flex;
		min-width: 0;
		flex: 1;
		flex-direction: column;
		gap: 2px;
	}

	.check-row strong,
	.plugin-row strong,
	.action-row strong {
		position: relative;
		z-index: 3;
		font-size: 12px;
		font-weight: 650;
	}

	.check-row small,
	.plugin-row small {
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
	}

	.existing-config-indicator {
		position: absolute;
		z-index: 3;
		top: 50%;
		right: 8px;
		display: grid;
		width: 24px;
		height: 24px;
		place-items: center;
		color: var(--text);
		transform: translateY(-50%);
	}

	.toggle-card {
		position: relative;
		min-height: 44px;
		box-sizing: border-box;
		padding: 7px 8px 7px 42px;
	}

	.toggle-card input {
		position: absolute;
		inset: 0 auto 0 0;
		z-index: 2;
		width: 34px;
		height: 100%;
		margin: 0;
		cursor: pointer;
		opacity: 0;
	}

	.toggle-card::before {
		position: absolute;
		top: 6px;
		bottom: 6px;
		left: 4px;
		width: 22px;
		box-sizing: border-box;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(8, 14, 16, 0.5);
		content: '';
		transition:
			background 140ms ease,
			border-color 140ms ease;
	}

	.toggle-card::after {
		position: absolute;
		top: 50%;
		left: 15px;
		width: 6px;
		height: 11px;
		border: solid #f2fff9;
		border-width: 0 2px 2px 0;
		content: '';
		opacity: 0;
		transform: translate(-50%, -58%) rotate(45deg);
		transition: opacity 140ms ease;
	}

	.toggle-card:has(input:checked)::before {
		border-color: #3d9b7c;
		background: #2e8065;
	}

	.toggle-card:has(input:checked)::after {
		opacity: 1;
	}

	.check-row:has(input:checked):not(.destination-disabled) {
		border-color: #64c6a7;
		background: rgba(57, 155, 130, 0.12);
	}

	.toggle-card:has(input:focus-visible) {
		outline: 3px solid rgba(57, 155, 130, 0.26);
		outline-offset: 1px;
	}

	.source-toggle-card::before {
		top: 50%;
		bottom: auto;
		left: 8px;
		height: 22px;
		border-radius: 50%;
		transform: translateY(-50%);
	}

	.source-toggle-card::after {
		left: 19px;
		width: 10px;
		height: 10px;
		border: 0;
		border-radius: 50%;
		background: #f2fff9;
		transform: translate(-50%, -50%);
	}

	.source-plugin-card {
		opacity: 1;
		transform: perspective(800px) rotateX(0deg);
		transform-origin: center top;
		animation: source-card-enter 200ms cubic-bezier(0, 0, 0.5, 1) both;
		animation-delay: var(--source-card-delay, 0ms);
	}

	.destination-plugin-card {
		opacity: 1;
		transform: perspective(800px) rotateX(0deg);
		transform-origin: center top;
		animation: destination-card-enter 200ms cubic-bezier(0, 0, 0.5, 1) both;
		animation-delay: var(--destination-card-delay, 0ms);
	}

	.destination-disabled.destination-plugin-card,
	.destination-disabled.destination-plugin-card:hover {
		opacity: 0.45;
		border-color: rgba(211, 232, 225, 0.08);
		background: rgba(255, 255, 255, 0.025);
		cursor: not-allowed;
		filter: saturate(0.55);
	}

	@keyframes source-card-enter {
		from {
			transform: perspective(800px) rotateX(-90deg);
		}
		to {
			transform: perspective(800px) rotateX(0deg);
		}
	}

	@keyframes destination-card-enter {
		from {
			transform: perspective(800px) rotateX(-90deg);
		}
		to {
			transform: perspective(800px) rotateX(0deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.source-plugin-card,
		.destination-plugin-card {
			animation: none;
			transform: none;
		}

		.preview-spinner,
		.destination-refresh-spinner,
		.destination-config-refresh-spinner,
		.migration-status-progress.working > span {
			animation: none;
		}
	}

	.plugin-search {
		display: flex;
		box-sizing: border-box;
		height: 34px;
		flex: 0 0 34px;
		align-items: center;
		gap: 8px;
		min-height: 34px;
		margin-bottom: 8px;
		padding: 7px 9px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.045);
		color: var(--text-muted);
	}

	.plugin-search:focus-within {
		border-color: #399b82;
		outline: 2px solid rgba(57, 155, 130, 0.2);
		outline-offset: 1px;
	}

	.plugin-search.filter-active {
		border-color: #64c6a7;
		background: rgba(57, 155, 130, 0.12);
		box-shadow: inset 0 0 0 1px rgba(211, 255, 242, 0.12);
	}

	.plugin-search.filter-active:focus-within {
		border-color: #b1ebd6;
		outline-color: rgba(57, 155, 130, 0.32);
		background: rgba(57, 155, 130, 0.16);
	}

	.plugin-search input {
		width: auto;
		min-width: 0;
		flex: 1;
		height: 18px;
		border: 0;
		outline: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 12px;
	}

	.plugin-search input::placeholder {
		color: #71827c;
	}

	.clear-plugin-search {
		display: grid;
		width: 24px;
		height: 24px;
		flex: 0 0 24px;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}

	.clear-plugin-search:hover,
	.clear-plugin-search:focus-visible {
		background: rgba(255, 255, 255, 0.08);
		color: var(--text);
		outline: none;
	}

	.enabled-filter-toggle {
		display: inline-flex;
		height: 24px;
		flex: 0 0 auto;
		align-items: center;
		gap: 5px;
		padding: 0 7px;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
		font-size: 12px;
		font-weight: 700;
		transition:
			border-color 140ms ease,
			background 140ms ease,
			color 140ms ease;
	}

	.enabled-filter-toggle:hover,
	.enabled-filter-toggle:focus-visible {
		border-color: rgba(57, 155, 130, 0.38);
		color: var(--text);
		outline: none;
	}

	.enabled-filter-toggle.active {
		border-color: #64c6a7;
		background: #399b82;
		color: #f2fff9;
		box-shadow: inset 0 0 0 1px rgba(211, 255, 242, 0.24);
	}

	.enabled-filter-toggle.active:hover,
	.enabled-filter-toggle.active:focus-visible {
		border-color: #b1ebd6;
		background: #45a88e;
		color: #ffffff;
	}

	.plugin-row {
		position: relative;
		display: grid;
		flex: 0 0 auto;
		box-sizing: border-box;
		align-items: center;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 8px;
		min-height: 64px;
		padding: 6px 8px;
		border: 1px solid rgba(211, 232, 225, 0.08);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.025);
	}

	.plugin-first-row {
		display: block;
		min-height: 56px;
		padding: 0 50px 0 40px;
		overflow: hidden;
	}

	.plugin-card-main {
		position: absolute;
		z-index: 2;
		inset: 0 50px 0 40px;
		display: grid;
		width: auto;
		height: 100%;
		box-sizing: border-box;
		grid-template-columns: minmax(80px, 1fr) minmax(132px, auto);
		align-items: center;
		gap: 8px;
		padding: 6px 8px;
		border: 0;
		background: transparent;
		color: var(--text);
		cursor: pointer;
		text-align: left;
		touch-action: manipulation;
		transition:
			background 140ms ease,
			box-shadow 140ms ease;
	}

	.plugin-card-main:focus-visible {
		box-shadow: inset 0 0 0 2px #399b82;
	}

	.plugin-card-toggle {
		position: absolute;
		z-index: 12;
		top: 0;
		bottom: 0;
		left: 6px;
		display: grid;
		width: 34px;
		place-items: center;
		padding: 0;
		border: 0;
		border-right: 1px solid var(--line-strong);
		border-radius: 4px 0 0 4px;
		background: transparent;
		cursor: pointer;
	}

	.plugin-card-checkbox {
		position: relative;
		width: 22px;
		height: 44px;
		justify-self: start;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(8, 14, 16, 0.5);
		transition:
			border-color 140ms ease,
			background 140ms ease;
	}

	.plugin-card-checkbox::after {
		position: absolute;
		top: 50%;
		left: 50%;
		width: 6px;
		height: 11px;
		border: solid #f2fff9;
		border-width: 0 2px 2px 0;
		content: '';
		opacity: 0;
		transform: translate(-50%, -58%) rotate(45deg);
	}

	.plugin-card-toggle.selected .plugin-card-checkbox {
		border-color: #3d9b7c;
		background: #2e8065;
	}

	.plugin-card-toggle.selected .plugin-card-checkbox::after {
		opacity: 1;
	}

	.plugin-card-toggle:hover,
	.plugin-card-toggle:focus-visible {
		border-right-color: #399b82;
		background: rgba(57, 155, 130, 0.08);
	}

	.plugin-card-toggle:hover .plugin-card-checkbox,
	.plugin-card-toggle:focus-visible .plugin-card-checkbox {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.16);
	}

	.plugin-card-toggle.selected:hover,
	.plugin-card-toggle.selected:focus-visible {
		border-right-color: #64c6a7;
		background: rgba(57, 155, 130, 0.08);
	}

	.plugin-card-toggle.selected:hover .plugin-card-checkbox,
	.plugin-card-toggle.selected:focus-visible .plugin-card-checkbox {
		border-color: #64c6a7;
		background: #399b82;
	}

	.plugin-first-row:has(.plugin-card-main:hover):has(.plugin-card-toggle:not(.selected))
		.plugin-card-toggle,
	.plugin-first-row:has(.plugin-card-main:focus-visible):has(.plugin-card-toggle:not(.selected))
		.plugin-card-toggle {
		border-right-color: #399b82;
		background: rgba(57, 155, 130, 0.08);
	}

	.plugin-first-row:has(.plugin-card-main:hover):has(.plugin-card-toggle:not(.selected))
		.plugin-card-checkbox,
	.plugin-first-row:has(.plugin-card-main:focus-visible):has(.plugin-card-toggle:not(.selected))
		.plugin-card-checkbox {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.16);
	}

	.plugin-first-row:has(.plugin-setup-button:hover):has(.plugin-card-toggle:not(.selected))
		.plugin-card-toggle,
	.plugin-first-row:has(.plugin-setup-button:focus-visible):has(.plugin-card-toggle:not(.selected))
		.plugin-card-toggle {
		border-right-color: #399b82;
		background: rgba(57, 155, 130, 0.08);
	}

	.plugin-first-row:has(.plugin-setup-button:hover):has(.plugin-card-toggle:not(.selected))
		.plugin-card-checkbox,
	.plugin-first-row:has(.plugin-setup-button:focus-visible):has(.plugin-card-toggle:not(.selected))
		.plugin-card-checkbox {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.16);
	}

	.plugin-card-main:hover ~ .plugin-setup-button:not(.active),
	.plugin-card-main:focus-visible ~ .plugin-setup-button:not(.active) {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.16);
		color: #b1ebd6;
		box-shadow: inset 0 0 0 1px rgba(158, 218, 197, 0.18);
	}

	.plugin-card-main:hover ~ .plugin-setup-button.active,
	.plugin-card-main:focus-visible ~ .plugin-setup-button.active {
		border-color: #64c6a7;
		background: #399b82;
		color: #f2fff9;
		box-shadow: inset 0 0 0 1px rgba(211, 255, 242, 0.24);
	}

	.plugin-card-route {
		display: grid;
		min-width: 132px;
		height: 28px;
		align-items: center;
		grid-template-columns: 46px 18px minmax(54px, 1fr);
		gap: 4px;
		box-sizing: border-box;
		padding: 2px 0;
	}

	.migration-source-chip,
	.migration-target-chip,
	.migration-target-empty {
		display: grid;
		box-sizing: border-box;
		min-width: 46px;
		height: 24px;
		place-items: center;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.035);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 700;
	}

	.migration-target-grid {
		display: flex;
		min-width: 54px;
		align-items: center;
		gap: 3px;
		overflow-x: auto;
		overflow-y: hidden;
		white-space: nowrap;
	}

	.migration-target-chip,
	.migration-target-empty {
		flex: 0 0 46px;
	}

	.plugin-setup-button {
		position: absolute;
		z-index: 10;
		top: 0;
		right: 0;
		bottom: 0;
		display: grid;
		width: 50px;
		height: auto;
		place-items: center;
		padding: 0;
		border: 0;
		border-left: 1px solid var(--line-strong);
		border-radius: 0 4px 4px 0;
		background: rgba(255, 255, 255, 0.045);
		color: var(--text-muted);
		cursor: pointer;
		touch-action: manipulation;
		transition:
			background 140ms ease,
			border-color 140ms ease,
			color 140ms ease;
	}

	.plugin-setup-button:hover:not(.active),
	.plugin-setup-button:focus-visible:not(.active) {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.16);
		color: #b1ebd6;
		box-shadow: inset 0 0 0 1px rgba(158, 218, 197, 0.18);
		outline: none;
	}

	.plugin-setup-button.active {
		border-color: #64c6a7;
		background: #399b82;
		color: #f2fff9;
		box-shadow: inset 0 0 0 1px rgba(211, 255, 242, 0.24);
	}

	.plugin-setup-button.active:hover,
	.plugin-setup-button.active:focus-visible {
		border-color: #64c6a7;
		background: #399b82;
		color: #f2fff9;
		box-shadow: inset 0 0 0 1px rgba(211, 255, 242, 0.24);
	}

	.plugin-select {
		display: flex;
		min-width: 0;
		align-items: center;
		gap: 8px;
		cursor: pointer;
	}

	.plugin-source-select {
		width: 100%;
		max-width: none;
		grid-column: 1 / -1;
		padding: 6px 7px;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.045);
		color: var(--text-muted);
		font: inherit;
		font-size: 12px;
	}

	.plugin-row > :global(.availability-icon) {
		position: absolute;
		top: 12px;
		right: 8px;
	}

	.plugin-source-select:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.plugin-unavailable {
		opacity: 0.5;
	}

	.unavailable-label {
		grid-column: 2 / 4;
		text-align: right;
	}

	.action-row {
		display: flex;
		min-height: 50px;
		flex-direction: column;
		justify-content: center;
		gap: 7px;
		padding: 7px 8px;
		border: 1px solid rgba(211, 232, 225, 0.08);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.025);
	}

	.mode-options {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 5px;
	}

	.mode-options button {
		display: inline-flex;
		min-height: 28px;
		align-items: center;
		justify-content: center;
		gap: 5px;
		padding: 5px 7px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
		font-size: 12px;
		font-weight: 650;
		transition:
			border-color 140ms ease,
			background 140ms ease,
			color 140ms ease;
	}

	.mode-options button.active {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.16);
		color: #b1ebd6;
	}

	.mode-options button:hover:not(:disabled) {
		border-color: rgba(57, 155, 130, 0.58);
		background: rgba(57, 155, 130, 0.1);
		color: var(--text);
	}

	.mode-options button.active:hover:not(:disabled) {
		border-color: #64c6a7;
		background: rgba(57, 155, 130, 0.24);
		color: #d4f5e8;
	}

	.mode-options button:disabled {
		cursor: default;
		opacity: 0.55;
	}

	.mode-options button:focus-visible {
		outline: 2px solid rgba(57, 155, 130, 0.25);
		outline-offset: 1px;
	}

	.empty-copy,
	.migrator-message {
		margin: 8px 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.4;
	}

	.flow-guide {
		position: absolute;
		top: 50%;
		left: 50%;
		display: grid;
		grid-template-columns: 36px minmax(0, 1fr);
		align-items: start;
		gap: 10px;
		width: min(260px, calc(100% - 16px));
		margin: 0;
		transform: translate(-50%, -50%);
		padding: 12px;
		border: 1px solid rgba(57, 155, 130, 0.24);
		border-radius: 6px;
		background: rgba(57, 155, 130, 0.06);
	}

	.flow-guide-destination {
		top: 33%;
	}

	.flow-guide-icon {
		display: grid;
		width: 36px;
		height: 36px;
		place-items: center;
		border: 1px solid rgba(57, 155, 130, 0.42);
		border-radius: 5px;
		background: rgba(57, 155, 130, 0.12);
		color: #9edac5;
	}

	.flow-guide strong {
		display: block;
		margin-bottom: 3px;
		color: var(--text);
		font-size: 12px;
		font-weight: 650;
	}

	.flow-guide p {
		margin: 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.config-preview {
		min-height: 150px;
		max-height: none;
		display: flex;
		flex: 0 0 auto;
		flex-direction: column;
		margin-top: 0;
		border: 1px solid var(--line);
		border-radius: 7px;
		background: rgba(10, 16, 17, 0.52);
		overflow: hidden;
	}

	.preview-resizer {
		display: grid;
		flex: 0 0 10px;
		height: 10px;
		place-items: center;
		margin: 0;
		cursor: row-resize;
		touch-action: none;
		-webkit-user-select: none;
		user-select: none;
		outline: none;
	}

	.preview-resizer span {
		width: 64px;
		height: 4px;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		background: rgba(211, 232, 225, 0.12);
		transition:
			width 140ms ease,
			border-color 140ms ease,
			background 140ms ease;
	}

	.preview-resizer:hover span,
	.preview-resizer:focus-visible span,
	.preview-resizer.dragging span {
		width: 84px;
		border-color: #64c6a7;
		background: #399b82;
	}

	.preview-header {
		display: flex;
		min-height: 48px;
		align-items: center;
		gap: 12px;
		padding: 8px 10px;
		border-bottom: 1px solid var(--line);
	}

	.preview-context {
		display: flex;
		min-width: 0;
		align-items: baseline;
		gap: 8px;
		margin-right: auto;
	}

	.preview-eyebrow {
		margin: 0 0 2px;
		color: #7dc6ae;
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.preview-header h2 {
		margin: 0;
		font-size: 12px;
		font-weight: 650;
	}

	.preview-open-button {
		display: inline-flex;
		height: 34px;
		flex: 0 0 auto;
		align-items: center;
		gap: 7px;
		padding: 0 9px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.045);
		color: var(--text-muted);
		cursor: pointer;
		font-size: 12px;
		font-weight: 650;
		transition:
			border-color 140ms ease,
			background 140ms ease,
			color 140ms ease;
	}

	.preview-open-button:hover:not(:disabled),
	.preview-open-button:focus-visible:not(:disabled) {
		border-color: var(--accent-orange);
		background: color-mix(in srgb, var(--accent-orange) 14%, transparent);
		color: var(--text);
		outline: none;
	}

	.preview-open-button:disabled {
		cursor: default;
		opacity: 0.55;
	}

	.preview-spinner {
		display: inline-grid;
		width: 14px;
		height: 14px;
		place-items: center;
		animation: preview-spinner-spin 700ms linear infinite;
	}

	@keyframes preview-spinner-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.preview-source select {
		min-width: 150px;
		padding: 5px 7px;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.045);
		color: var(--text);
		font: inherit;
		font-size: 12px;
	}

	.preview-body {
		display: flex;
		min-height: 0;
		flex: 1 1 auto;
		flex-direction: column;
		overflow: auto;
	}

	.preview-layout {
		display: grid;
		min-height: 0;
		flex: 1 1 auto;
		grid-template-columns: minmax(0, 1fr) 260px;
		gap: 8px;
		padding: 0 10px 10px;
	}

	.preview-layout .preview-body {
		min-width: 0;
		border-right: 1px solid var(--line);
	}

	.migration-status-pane {
		display: flex;
		min-width: 0;
		min-height: 0;
		flex-direction: column;
		overflow: hidden;
	}

	.migration-status-header {
		display: flex;
		min-height: 30px;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		border-bottom: 1px solid var(--line);
	}

	.migration-status-header .preview-eyebrow {
		margin: 0;
	}

	.migration-status-header > span {
		color: var(--text-muted);
		font-size: 12px;
	}

	.migration-status-list {
		display: flex;
		min-height: 0;
		flex-direction: column;
		gap: 6px;
		padding-top: 8px;
		overflow: auto;
	}

	.migration-status-row {
		padding: 7px 8px;
		border: 1px solid rgba(211, 232, 225, 0.08);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.025);
	}

	.migration-status-row-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.migration-status-row-header > div {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 2px;
	}

	.migration-status-row-header strong {
		font-size: 12px;
	}

	.migration-status-row-header small,
	.migration-status-route,
	.status-empty {
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
	}

	.migration-status-icon {
		display: grid;
		width: 24px;
		height: 24px;
		flex: 0 0 24px;
		place-items: center;
		border: 1px solid var(--line);
		border-radius: 50%;
		color: var(--text-muted);
	}

	.status-pending-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--text-dim);
	}

	.migration-status-route {
		display: flex;
		margin-top: 5px;
		gap: 5px;
		overflow: hidden;
		white-space: nowrap;
	}

	.migration-status-progress {
		height: 4px;
		margin-top: 7px;
		border-radius: 999px;
		background: rgba(211, 232, 225, 0.08);
		overflow: hidden;
	}

	.migration-status-progress > span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--text-dim);
		transition: width 180ms ease;
	}

	.migration-status-progress.working > span {
		background: var(--accent-orange);
		animation: migration-progress-pulse 900ms ease-in-out infinite alternate;
	}

	.migration-status-progress.success > span {
		background: #64c6a7;
	}

	.migration-status-progress.error > span {
		background: #e07967;
	}

	.status-empty {
		margin: 10px 0;
		text-align: center;
	}

	@keyframes migration-progress-pulse {
		from {
			opacity: 0.55;
		}
		to {
			opacity: 1;
		}
	}

	.preview-meta {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		padding: 6px 10px 0;
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
	}

	.preview-body pre {
		margin: 6px 10px 10px;
		color: #bcd8cf;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 13px;
		line-height: 1.45;
		white-space: pre-wrap;
	}

	.preview-json .json-token-key {
		color: #86c7e8;
	}

	.preview-json .json-token-string {
		color: #c8d99b;
	}

	.preview-json .json-token-number {
		color: #e6b878;
	}

	.preview-json .json-token-boolean {
		color: #d9a7df;
	}

	.preview-json .json-token-null {
		color: #a9a9b8;
	}

	.preview-json .json-token-comment {
		color: var(--text-muted);
		font-style: italic;
	}

	.preview-placeholder,
	.preview-error {
		margin: auto;
		padding: 12px;
		text-align: center;
		color: var(--text-muted);
		font-size: 12px;
	}

	.preview-error {
		color: #ff9c88;
	}

	.migrator-warning {
		display: flex;
		gap: 8px;
		padding: 9px 12px;
		border-left: 2px solid #d39b38;
		background: rgba(211, 155, 56, 0.1);
		color: #d9b86e;
		font-size: 12px;
		line-height: 1.4;
	}

	.migrator-warning strong {
		color: #f0cf84;
		font-weight: 650;
	}

	.migrator-message {
		margin: 8px 0 0;
	}

	.success-message {
		color: #7dc6ae;
	}

	.error-message {
		color: #ff9c88;
	}

	.primary-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		min-height: 34px;
		padding: 7px 11px;
		border-radius: 5px;
		cursor: pointer;
		font-size: 12px;
		font-weight: 650;
	}

	.primary-action {
		border: 1px solid #399b82;
		background: #2e806c;
		color: #f1fff9;
	}

	.primary-action:hover:not(:disabled),
	.primary-action:focus-visible {
		background: #399b82;
		outline: none;
	}

	.primary-action:disabled {
		cursor: default;
		opacity: 0.55;
	}

	@media (max-width: 1100px) {
		.migrator-flow {
			min-width: 900px;
			grid-template-columns: repeat(4, minmax(210px, 1fr));
			overflow-x: auto;
			overflow-y: hidden;
		}
	}

	@media (max-width: 640px) {
		.migrator-header {
			align-items: flex-start;
			flex-direction: column;
			padding: 10px 0;
		}

		.header-actions {
			width: 100%;
			justify-content: flex-end;
		}

		.header-copy {
			align-items: flex-start;
			flex-wrap: wrap;
		}

		.flow-column {
			max-height: 280px;
		}
	}
</style>
