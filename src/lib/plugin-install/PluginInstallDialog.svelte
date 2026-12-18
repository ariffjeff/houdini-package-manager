<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import GithubLogo from '#lib/assets/GithubLogo.svelte';
	import houdiniBadge from '#lib/assets/houdini_badge_flat.svg';
	import {
		compareVersionLabels,
		sortAndMarkLatestVersionOptions
	} from '#lib/activation-map/plugin-detail.ts';
	import {
		Check,
		Download,
		FileCheck2,
		GitCommitHorizontal,
		Pencil,
		ShieldCheck,
		Tag,
		TriangleAlert
	} from '@lucide/svelte';
	import type { ActivationTarget } from '#lib/activation-map/types.ts';
	import type {
		HoudiniInstall,
		PackageManifestPreflight,
		PluginDestinationPreflight
	} from '#lib/houdini/types.ts';
	import { preflightPluginDestination, runHoudiniPluginAction } from '#lib/houdini/client.ts';
	import ConfigFixesPanel from '#lib/live-json-editor/ConfigFixesPanel.svelte';
	import PackageConfigControls from '#lib/live-json-editor/PackageConfigControls.svelte';
	import ConfigPreviewPanel from '#lib/live-json-editor/ConfigPreviewPanel.svelte';
	import {
		fixBasicJsonSyntax,
		inspectPackageConfig,
		mergeHpmMetadataPreviewText,
		refreshHpmMetadataPreviewText,
		removeHpmMetadataPreviewText
	} from '#lib/houdini/package-ingester.ts';
	import { isHoudiniPredefinedVariable } from '#lib/houdini/predefined-variables.ts';
	import {
		correctedConfigText,
		createConfigFixState,
		evaluateConfigVariables,
		findConfigControlRanges,
		type ConfigFixState,
		updatePackageConfigText
	} from '#lib/live-json-editor/config-editor.ts';
	import type { ConfigControllerId } from '#lib/live-json-editor/highlight-controller.ts';
	import { autofixIdForIssueCode } from '#lib/live-json-editor/config-autofix-catalog.ts';
	import type { ConfigureDialogPersistedState } from '#lib/plugin-discovery/types.ts';
	import { configuredPluginDestination } from './destination';
	import {
		normalizeConfigurePath,
		resolveConfigureMode,
		selectedVersionMatchesTarget,
		type ConfigureDestinationKind
	} from './configure-mode';
	import type {
		ConfigureDialogEditContext,
		ConfigureDialogMode,
		InstallDialogOptions,
		InstallDialogState,
		InstallDialogPlugin,
		InstallDialogSelection,
		InstallVersionOption
	} from './types';

	type InstallDraft = {
		packageFile: string;
		version: string;
		selectedInstallIds: string[];
		destinationChoice: string;
		customDestination: string;
		manifestText: string;
		manifestTextInitial: string;
		openInstalledFolder: boolean;
		openInstalledConfig: boolean;
	};

	type ManifestEditMode = 'controls' | 'manual';
	type CurrentChange = {
		label: string;
		controllerId: ConfigControllerId;
		kind: 'added' | 'removed' | 'changed';
	};

	let {
		plugin,
		versions,
		installs,
		targets,
		remoteSourceOptions,
		hpmPluginDestination,
		installState,
		message,
		presentation = 'dialog',
		mode: propMode = 'install',
		editContext,
		initialConfigureState,
		onClose,
		onCancel,
		onInstall,
		onConfigureStateChange,
		onModeChange
	}: {
		plugin: InstallDialogPlugin;
		versions: InstallVersionOption[];
		installs: HoudiniInstall[];
		targets: ActivationTarget[];
		remoteSourceOptions: string[];
		hpmPluginDestination: string;
		installState: InstallDialogState;
		message: string;
		presentation?: 'dialog' | 'page';
		mode?: ConfigureDialogMode;
		editContext?: ConfigureDialogEditContext;
		initialConfigureState?: ConfigureDialogPersistedState;
		onClose: () => void;
		onCancel: () => void;
		onInstall: (
			selection: InstallDialogSelection,
			options: InstallDialogOptions
		) => void | Promise<void>;
		onConfigureStateChange?: (state: ConfigureDialogPersistedState) => void;
		onModeChange?: (mode: ConfigureDialogMode) => void;
	} = $props();

	let mode = $state<ConfigureDialogMode>('install');
	let effectiveEditContext = $state<ConfigureDialogEditContext | null>(null);

	let draft = $state<InstallDraft>({
		packageFile: '',
		version: '',
		selectedInstallIds: [],
		destinationChoice: 'custom',
		customDestination: '',
		manifestText: '',
		manifestTextInitial: '',
		openInstalledFolder: false,
		openInstalledConfig: false
	});
	let manifestConfig = $state<Record<string, unknown> | null>(null);
	let effectiveManifestConfig = $derived.by(() =>
		parseManifestObject(effectiveManifestInspectionText)
	);
	let incomingHasHpmMetadata = $derived.by(() => {
		const config = manifestConfig;
		return Boolean(
			config && typeof config.hpm === 'object' && config.hpm !== null && !Array.isArray(config.hpm)
		);
	});
	let manifestEditMode = $state<ManifestEditMode>('controls');
	let manifestDestination = $state('');
	let manifestFixState = $state<ConfigFixState>(createConfigFixState({}, { defaultHpath: '' }));
	let hoveredConfigController = $state<ConfigControllerId | null>(null);
	let includeHpmMetadata = $state(true);
	let hpmMetadataChanged = $state(false);
	let hpmFolderActionState = $state<'idle' | 'working' | 'success' | 'error'>('idle');
	let hpmFolderActionMessage = $state('');
	let hpmPluginFolderExists = $state<boolean | null>(null);
	let hpmFolderPreflightTimeout: number | null = null;
	let destinationExistsByPath = $state<Record<string, boolean | null>>({});
	let editDestinationOverride = $state('');
	let liveMissingPaths = $state<string[]>([]);
	let liveMissingPathValues = $state<string[]>([]);
	let livePathValidationState = $state<'idle' | 'validating' | 'ready'>('idle');
	let livePathValidationValue = $state('');
	let livePathValidationTimeout: number | null = null;
	let livePathValidationRequest = 0;
	let destinationPreflight = $state<PluginDestinationPreflight | null>(null);
	let destinationPreflightStatus = $state<'idle' | 'checking' | 'ready' | 'error'>('idle');
	let destinationPreflightRequest = 0;
	let destinationPreflightTimeout: number | null = null;
	let destinationPreflightError = $state('');
	let archiveExistingContents = $state(true);
	let applyConfigPreviewOpen = $state(false);
	let observedApplyAddPathFix = false;
	let observedApplyJsonSyntaxFix = false;
	let showNonTaggedCommits = $state(false);
	let versionQuery = $state('');
	let initialPackageFile = $state('');
	let initialDraftVersion = $state('');
	let initialSelectedInstallIds = $state<string[]>([]);
	let initialDestinationChoice = $state('custom');
	let initialCustomDestination = $state('');
	let initialIncludeHpmMetadata = $state(true);
	let initialManifestConfig = $state<Record<string, unknown> | null>(null);
	let initialApplySourcePathFix = $state(false);
	let initialApplyPathAliasFix = $state(false);
	let initialApplyPathAliasLocationFix = $state(false);
	let initialMigrateLegacyPath = $state(false);
	let packageFiles = $derived(
		plugin.packageFiles ?? (plugin.packageFile ? [plugin.packageFile] : [])
	);

	let visibleVersions = $derived(
		sortAndMarkLatestVersionOptions(
			showNonTaggedCommits
				? versions.map((version) => ({
						...version,
						isInstalled: mode === 'edit' && effectiveEditContext?.currentVersion === version.value
					}))
				: versions
						.filter((version: InstallVersionOption) => version.kind === 'tag')
						.map((version) => ({
							...version,
							isInstalled: mode === 'edit' && effectiveEditContext?.currentVersion === version.value
						}))
		)
	);
	let requestedVersion = $derived(
		visibleVersions.some((version: InstallVersionOption) => version.value === draft.version)
			? draft.version
			: (visibleVersions[0]?.value ?? '')
	);
	let selectedVersion = $derived(
		visibleVersions.find((version: InstallVersionOption) => version.value === requestedVersion)
	);
	let filteredVersions = $derived.by(() => {
		const query = versionQuery.trim().toLowerCase();

		return visibleVersions.filter((version: InstallVersionOption) => {
			const matchesQuery =
				!query ||
				(version.label ?? '').toLowerCase().includes(query) ||
				version.value.toLowerCase().includes(query);
			return matchesQuery || version.value === requestedVersion;
		});
	});
	let selectedInstallCount = $derived(
		installs.filter((install: HoudiniInstall) => draft.selectedInstallIds.includes(install.id))
			.length
	);
	let requestedDestination = $derived(
		mode === 'edit' && editDestinationOverride
			? editDestinationOverride
			: draft.destinationChoice === 'custom'
				? draft.customDestination.trim()
				: draft.destinationChoice
	);
	let existingPluginPathOptions = $derived.by(() =>
		[
			...new Set(
				targets
					.filter(
						(target: ActivationTarget) =>
							target.pluginId === plugin.id &&
							target.status !== 'missing' &&
							Boolean(target.sourcePaths?.length)
					)
					.flatMap((target: ActivationTarget) => target.sourcePaths ?? [])
					.map((sourcePath: string) => sourcePath.trim().replace(/\\/g, '/'))
					.filter(Boolean)
			)
		].filter(
			(sourcePath) =>
				!remoteSourceOptions.some((remoteSource) => remoteSource.replace(/\\/g, '/') === sourcePath)
		)
	);
	function destinationChoiceForPath(destination: string): string {
		return remoteSourceOptions.includes(destination) ||
			existingPluginPathOptions.includes(destination)
			? destination
			: 'custom';
	}
	let customDestinationChanged = $derived(
		draft.destinationChoice === 'custom' && draft.customDestination.trim() !== manifestDestination
	);
	let selectedManifestPreflight = $derived<PackageManifestPreflight | undefined>(
		plugin.manifestPreflight?.[draft.packageFile]
	);
	let effectiveManifestInspectionText = $derived.by(() => {
		if (manifestFixState.applyAddPathFix) {
			const sourceText =
				manifestFixState.applyJsonSyntaxFix && manifestFixState.jsonSyntaxFixText
					? manifestFixState.jsonSyntaxFixText
					: draft.manifestText;
			return correctedConfigText(manifestFixState, requestedDestination, sourceText, true);
		}
		if (manifestFixState.applyJsonSyntaxFix && manifestFixState.jsonSyntaxFixText) {
			return manifestFixState.jsonSyntaxFixText;
		}
		if (manifestEditMode === 'controls' && manifestConfig) {
			return correctedConfigText(
				manifestFixState,
				requestedDestination,
				draft.manifestText,
				requestedDestination !== manifestDestination
			);
		}
		return draft.manifestText;
	});
	let manifestIssues = $derived.by(() => {
		if (!effectiveManifestInspectionText.trim()) return selectedManifestPreflight?.issues ?? [];
		return inspectPackageConfig(effectiveManifestInspectionText).issues;
	});
	let manifestDraftError = $derived.by(() => {
		const inspectedText = effectiveManifestInspectionText;
		if (!inspectedText.trim()) {
			return draft.manifestTextInitial
				? 'The corrected manifest cannot be empty. Restore the inspected JSON or enter a JSON object.'
				: '';
		}
		try {
			const parsed = JSON.parse(inspectedText) as unknown;
			if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
				return 'The corrected manifest must have a JSON object as its root.';
			}
		} catch {
			return 'The corrected manifest is not valid JSON.';
		}
		return '';
	});
	let hpmMetadataIssueMessage = $derived.by(() => {
		if (!includeHpmMetadata || !manifestFixState.staleHpmMetadata) return '';
		const relevantTargets = targets.filter(
			(target: ActivationTarget) =>
				target.pluginId === plugin.id &&
				target.packageFile === draft.packageFile &&
				(mode !== 'edit' ||
					!(effectiveEditContext ?? editContext) ||
					target.installId === (effectiveEditContext ?? editContext)?.installId)
		);
		if (relevantTargets.some((target: ActivationTarget) => target.hpmMetadataInvalid)) {
			return 'HPM metadata is not in the standard structure. Recommended action: enable Refresh HPM metadata.';
		}
		return 'HPM metadata differs from the live Git checkout. Recommended action: enable Refresh HPM metadata.';
	});
	let unresolvedConfigIssueCount = $derived.by(() => {
		if (!packageFiles.length) return 0;

		const manifestIssueCodes = new Set(manifestIssues.map((issue) => issue.code));
		let count = manifestIssues.filter((issue) => {
			switch (issue.code) {
				case 'path-alias-location':
					return !manifestFixState.applyPathAliasLocationFix;
				case 'path-alias-conflict':
					return !manifestFixState.applyPathAliasFix;
				case 'deprecated-path':
					return !manifestFixState.migrateLegacyPath;
				default:
					return true;
			}
		}).length;

		if (!selectedManifestPreflight) count += 1;
		if (manifestDraftError) count += 1;
		count += manifestFixState.undefinedVariableReferences.length;

		if (
			manifestFixState.pathAliasLocationIssue &&
			!manifestIssueCodes.has('path-alias-location') &&
			!manifestFixState.applyPathAliasLocationFix
		) {
			count += 1;
		}
		if (
			manifestFixState.sourcePathFixCandidates.length > 0 &&
			!manifestFixState.applySourcePathFix
		) {
			count += 1;
		}
		if (
			manifestFixState.config.path !== undefined &&
			!manifestIssueCodes.has('deprecated-path') &&
			!manifestFixState.migrateLegacyPath
		) {
			count += 1;
		}
		if (hpmMetadataIssueMessage && !manifestFixState.applyHpmMetadataRefresh) {
			count += 1;
		}

		return count;
	});
	let currentChanges = $derived.by<CurrentChange[]>(() => {
		const changes: CurrentChange[] = [];
		if (draft.packageFile !== initialPackageFile) {
			changes.push({
				label: `Package file: ${draft.packageFile}`,
				controllerId: 'package-file',
				kind: 'changed'
			});
		}
		if (draft.version !== initialDraftVersion) {
			changes.push({
				label: `Version: ${draft.version}`,
				controllerId: 'package-version',
				kind: 'changed'
			});
		}
		const selectedIds = [...draft.selectedInstallIds].sort().join('|');
		const initialIds = [...initialSelectedInstallIds].sort().join('|');
		if (selectedIds !== initialIds) {
			changes.push({
				label: `Houdini targets: ${draft.selectedInstallIds.length}`,
				controllerId: 'install-targets',
				kind: 'changed'
			});
		}
		if (
			draft.destinationChoice !== initialDestinationChoice ||
			draft.customDestination !== initialCustomDestination
		) {
			changes.push({
				label: 'Plugin destination',
				controllerId: 'plugin-destination',
				kind: 'changed'
			});
		}
		if (
			(mode === 'install' && includeHpmMetadata) ||
			(mode === 'edit' &&
				(includeHpmMetadata !== initialIncludeHpmMetadata ||
					hpmMetadataChanged ||
					(includeHpmMetadata && manifestFixState.applyHpmMetadataRefresh)))
		) {
			changes.push({
				label:
					includeHpmMetadata && manifestFixState.applyHpmMetadataRefresh
						? 'Refresh HPM metadata'
						: 'HPM metadata',
				controllerId: 'hpm-metadata',
				kind:
					mode === 'install'
						? 'added'
						: includeHpmMetadata && !initialIncludeHpmMetadata
							? 'added'
							: !includeHpmMetadata && initialIncludeHpmMetadata
								? 'removed'
								: 'changed'
			});
		}
		if (manifestEditMode === 'manual' && draft.manifestText !== draft.manifestTextInitial) {
			changes.push({
				label: 'Manual manifest JSON',
				controllerId: 'manifest-editor',
				kind: 'changed'
			});
		}
		if (manifestFixState.applyJsonSyntaxFix) {
			changes.push({
				label: 'Fix JSON syntax',
				controllerId: 'manifest-draft-error',
				kind: 'added'
			});
		}
		if (manifestFixState.applySourcePathFix) {
			changes.push({
				label: 'Restore source path',
				controllerId: 'source-path-fix',
				kind: initialApplySourcePathFix ? 'changed' : 'added'
			});
		} else if (initialApplySourcePathFix) {
			changes.push({
				label: 'Restore source path',
				controllerId: 'source-path-fix',
				kind: 'removed'
			});
		}
		if (manifestFixState.applyPathAliasFix) {
			changes.push({
				label: 'Fix duplicate path aliases',
				controllerId: 'path-alias-conflict',
				kind: initialApplyPathAliasFix ? 'changed' : 'added'
			});
		} else if (initialApplyPathAliasFix) {
			changes.push({
				label: 'Fix duplicate path aliases',
				controllerId: 'path-alias-conflict',
				kind: 'removed'
			});
		}
		if (manifestFixState.applyPathAliasLocationFix) {
			changes.push({
				label: 'Normalize path aliases',
				controllerId: 'path-alias-location',
				kind: initialApplyPathAliasLocationFix ? 'changed' : 'added'
			});
		} else if (initialApplyPathAliasLocationFix) {
			changes.push({
				label: 'Normalize path aliases',
				controllerId: 'path-alias-location',
				kind: 'removed'
			});
		}
		if (manifestFixState.migrateLegacyPath) {
			changes.push({
				label: `Replace path with ${manifestFixState.legacyPathAlias}`,
				controllerId: 'deprecated-path',
				kind: initialMigrateLegacyPath ? 'changed' : 'added'
			});
		} else if (initialMigrateLegacyPath) {
			changes.push({
				label: 'Deprecated path replacement',
				controllerId: 'deprecated-path',
				kind: 'removed'
			});
		}

		const initialConfig = initialManifestConfig;
		if (initialConfig && manifestConfig) {
			const controlLabels: Record<string, string> = {
				enable: 'Enable package',
				load_package_once: 'Load package once',
				process_order: 'Process order',
				package_path: 'Package path',
				env: 'Environment',
				requires: 'Required packages',
				recommends: 'Recommended packages',
				preload_libraries: 'Preload libraries',
				show: 'Show package'
			};
			for (const key of Object.keys(controlLabels)) {
				const hadKey =
					Object.prototype.hasOwnProperty.call(initialConfig, key) &&
					initialConfig[key] !== undefined;
				const hasKey =
					Object.prototype.hasOwnProperty.call(manifestConfig, key) &&
					manifestConfig[key] !== undefined;
				if (
					hadKey !== hasKey ||
					JSON.stringify(initialConfig[key]) !== JSON.stringify(manifestConfig[key])
				) {
					changes.push({
						label: controlLabels[key],
						controllerId: key === 'env' ? 'package-env' : `package-control-${key}`,
						kind: !hadKey && hasKey ? 'added' : hadKey && !hasKey ? 'removed' : 'changed'
					});
				}
			}
		}
		return changes;
	});
	let manifestPreviewText = $derived(manifestConfig ? effectiveManifestInspectionText : '');
	let installPreviewText = $derived.by(() => {
		const sourceText =
			manifestEditMode === 'controls' && manifestFixState.applyJsonSyntaxFix
				? effectiveManifestInspectionText
				: manifestEditMode === 'controls' && manifestConfig
					? manifestPreviewText
					: draft.manifestText;
		if (!includeHpmMetadata) return removeHpmMetadataPreviewText(sourceText);
		if (
			mode === 'edit' &&
			manifestFixState.staleHpmMetadata &&
			manifestFixState.applyHpmMetadataRefresh
		) {
			const activeEditContext = effectiveEditContext ?? editContext;
			const existingTarget = targetForInstall(activeEditContext?.installId ?? '');
			return refreshHpmMetadataPreviewText(sourceText, {
				managed: true,
				repository: plugin.repositoryUrl ?? '',
				version:
					existingTarget?.resolvedVersion ?? activeEditContext?.currentVersion ?? requestedVersion,
				...(existingTarget?.resolvedCommit
					? { resolvedCommit: existingTarget.resolvedCommit }
					: {}),
				...(existingTarget?.payloadPath ? { resolvedPath: existingTarget.payloadPath } : {})
			});
		}
		return mergeHpmMetadataPreviewText(sourceText, {
			managed: true,
			repository: plugin.repositoryUrl ?? '',
			version: requestedVersion,
			...(plugin.pinnedCommit ? { approvedCommit: plugin.pinnedCommit } : {}),
			...(plugin.manifestBlobSha ? { approvedManifestBlobSha: plugin.manifestBlobSha } : {})
		});
	});
	let destinationLockedRanges = $derived(
		findConfigControlRanges(
			installPreviewText,
			['path', 'hpath', 'HOUDINI_PATH'],
			'plugin-destination',
			'Plugin destination',
			manifestFixState.migrateLegacyPath
				? 'deprecated-path'
				: manifestFixState.applySourcePathFix
					? 'source-path-fix'
					: undefined,
			manifestFixState.migrateLegacyPath
				? 'Replace deprecated path'
				: 'Restore source path from another config'
		)
	);
	let evaluatedVariables = $derived(installs[0]?.variables ?? {});
	let generatedConfigWarnings = $derived.by(() => {
		const inspection = inspectPackageConfig(installPreviewText);
		if (!inspection.config || inspection.fatal) return [];

		const config = inspection.config;
		const environmentEntries = Array.isArray(config.env)
			? config.env.filter(isConfigObject)
			: isConfigObject(config.env)
				? [config.env]
				: [];
		const hasHoudiniPath = environmentEntries.some((entry) =>
			entry.var === 'HOUDINI_PATH'
				? hasNonEmptyStringValue(entry.value)
				: hasNonEmptyStringValue(entry.HOUDINI_PATH)
		);
		const hasHpath = hasNonEmptyStringValue(config.hpath);
		const hasLegacyPath = hasNonEmptyStringValue(config.path);
		const warnings: string[] = [];

		if (!hasHpath && !hasLegacyPath && !hasHoudiniPath) {
			warnings.push(
				'Generated config has no effective Houdini load path. Add a non-empty top-level "hpath" or legacy "path", or "HOUDINI_PATH" inside an env[] object, to point Houdini at the plugin folder.'
			);
		}

		const aliasLocationIssue = inspection.issues.find(
			(issue) => issue.code === 'path-alias-location'
		);
		if (aliasLocationIssue) warnings.push(aliasLocationIssue.message);

		const definedPathAliases: string[] = [];
		if (hasHpath) definedPathAliases.push('hpath');
		if (hasLegacyPath) definedPathAliases.push('path');
		if (hasHoudiniPath) definedPathAliases.push('HOUDINI_PATH');
		definedPathAliases.push('HOUDINI_PACKAGE_PATH');

		const selectedInstalls = installs.filter((install) =>
			draft.selectedInstallIds.includes(install.id)
		);
		const variableEnvironments = selectedInstalls.length
			? selectedInstalls.map((install) => install.variables)
			: [evaluatedVariables];
		const unresolvedVariables: string[] = [];

		for (const variables of variableEnvironments) {
			const evaluatedText = evaluateConfigVariables(installPreviewText, variables);
			for (const match of evaluatedText.matchAll(
				/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g
			)) {
				const name = match[1] ?? match[2];
				if (
					name &&
					!isHoudiniPredefinedVariable(name) &&
					!definedPathAliases.includes(name) &&
					!unresolvedVariables.includes(name)
				) {
					unresolvedVariables.push(name);
				}
			}
		}

		if (liveMissingPaths.length) {
			warnings.push(
				`Package config references missing path${liveMissingPaths.length === 1 ? '' : 's'}: ${liveMissingPaths.join(', ')}. Restore or replace the source path.`
			);
		}

		if (unresolvedVariables.length) {
			const references = unresolvedVariables.map((name) => `$${name}`).join(', ');
			warnings.push(
				`Generated config still contains unresolved variable value(s): ${references}. Define each variable in the Houdini environment or a package env[] entry before installing.`
			);
		}

		return warnings;
	});
	let manifestHasFatalIssue = $derived.by(() => {
		return (
			Boolean(manifestDraftError) ||
			Boolean(selectedManifestPreflight?.fatal && draft.manifestText === draft.manifestTextInitial)
		);
	});
	let canInstall = $derived(
		installState !== 'working' &&
			packageFiles.includes(draft.packageFile) &&
			Boolean(requestedVersion) &&
			visibleVersions.some((version: InstallVersionOption) => version.value === requestedVersion) &&
			selectedInstallCount > 0 &&
			Boolean(requestedDestination)
	);
	let configurePageHasIssues = $derived(
		Boolean(manifestDraftError) ||
			manifestHasFatalIssue ||
			unresolvedConfigIssueCount > 0 ||
			generatedConfigWarnings.length > 0 ||
			liveMissingPaths.length > 0 ||
			(includeHpmMetadata &&
				manifestFixState.staleHpmMetadata &&
				!manifestFixState.applyHpmMetadataRefresh) ||
			selectedInstallCount === 0
	);

	function configureStateSnapshot(): ConfigureDialogPersistedState | null {
		if (!draft.packageFile) return null;
		return {
			draft: {
				packageFile: draft.packageFile,
				version: draft.version,
				selectedInstallIds: [...draft.selectedInstallIds],
				destinationChoice: draft.destinationChoice,
				customDestination: draft.customDestination,
				manifestText: draft.manifestText,
				manifestTextInitial: draft.manifestTextInitial,
				openInstalledFolder: draft.openInstalledFolder,
				openInstalledConfig: draft.openInstalledConfig
			},
			manifestEditMode,
			includeHpmMetadata,
			hpmMetadataChanged,
			manifestDestination,
			versionQuery,
			showNonTaggedCommits,
			applyConfigPreviewOpen,
			manifestFixState: {
				applyJsonSyntaxFix: manifestFixState.applyJsonSyntaxFix,
				jsonSyntaxFixText: manifestFixState.jsonSyntaxFixText,
				applyAddPathFix: manifestFixState.applyAddPathFix,
				applySourcePathFix: manifestFixState.applySourcePathFix,
				sourcePathFixPath: manifestFixState.sourcePathFixPath,
				applyPathAliasFix: manifestFixState.applyPathAliasFix,
				applyPathAliasLocationFix: manifestFixState.applyPathAliasLocationFix,
				migrateLegacyPath: manifestFixState.migrateLegacyPath,
				legacyPathAlias: manifestFixState.legacyPathAlias
			}
		};
	}

	onMount(() => {
		mode = propMode;
		effectiveEditContext = editContext ?? null;
		resetDraft();
		const persistOnPageExit = () => {
			const snapshot = configureStateSnapshot();
			if (snapshot) onConfigureStateChange?.(snapshot);
		};
		window.addEventListener('pagehide', persistOnPageExit);
		window.addEventListener('beforeunload', persistOnPageExit);
		return () => {
			window.removeEventListener('pagehide', persistOnPageExit);
			window.removeEventListener('beforeunload', persistOnPageExit);
		};
	});
	$effect(() => {
		const snapshot = configureStateSnapshot();
		if (snapshot) onConfigureStateChange?.(snapshot);
	});
	$effect(() => {
		const applied = manifestFixState.applyAddPathFix;
		if (!applied && observedApplyAddPathFix && draft.manifestTextInitial) {
			updateManifestText(draft.manifestTextInitial, true);
		}
		observedApplyAddPathFix = applied;
	});
	$effect(() => {
		const applied = manifestFixState.applyJsonSyntaxFix;
		if (!applied && observedApplyJsonSyntaxFix) {
			manifestFixState.applyAddPathFix = false;
			if (draft.manifestTextInitial) updateManifestText(draft.manifestTextInitial, true);
		}
		observedApplyJsonSyntaxFix = applied;
	});
	onDestroy(() => {
		const snapshot = configureStateSnapshot();
		if (snapshot) onConfigureStateChange?.(snapshot);
		if (livePathValidationTimeout !== null) window.clearTimeout(livePathValidationTimeout);
		if (destinationPreflightTimeout !== null) window.clearTimeout(destinationPreflightTimeout);
		if (hpmFolderPreflightTimeout !== null) window.clearTimeout(hpmFolderPreflightTimeout);
	});

	function hpmPluginParentPath(destination: string): string {
		const normalized = destination.trim().replace(/[/\\]+$/, '');
		const separatorIndex = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
		return separatorIndex > 0 ? normalized.slice(0, separatorIndex) : normalized;
	}

	function configuredDestinationIsMissing(configuredDestination: string): boolean {
		const activeEditContext = effectiveEditContext ?? editContext;
		if (!activeEditContext) return false;
		const target = targets.find(
			(candidate) =>
				candidate.pluginId === activeEditContext.pluginId &&
				candidate.installId === activeEditContext.installId &&
				candidate.packageFile === activeEditContext.packageFile
		);
		if (!target) return false;
		if (target.status === 'missing') return true;

		const normalizedDestination = normalizeConfigurePath(configuredDestination);
		const missingPaths = [...(target.missingPaths ?? []), ...(target.stalePaths ?? [])].map(
			(sourcePath) => normalizeConfigurePath(sourcePath)
		);
		if (missingPaths.some((sourcePath) => sourcePath === normalizedDestination)) return true;

		return false;
	}

	function destinationKindForPath(destination: string): ConfigureDestinationKind {
		const normalizedDestination = normalizeConfigurePath(destination);
		if (
			hpmPluginDestination &&
			normalizeConfigurePath(hpmPluginDestination) === normalizedDestination
		) {
			return 'hpm';
		}
		if (
			remoteSourceOptions.some(
				(remoteSource) => normalizeConfigurePath(remoteSource) === normalizedDestination
			)
		) {
			return 'discovered';
		}
		if (
			existingPluginPathOptions.some(
				(existingPath) => normalizeConfigurePath(existingPath) === normalizedDestination
			)
		) {
			return 'existing';
		}
		return 'custom';
	}

	function knownDestinationExists(destination: string): boolean | null {
		const normalizedDestination = normalizeConfigurePath(destination);
		if (
			hpmPluginDestination &&
			normalizeConfigurePath(hpmPluginDestination) === normalizedDestination
		) {
			return hpmPluginFolderExists;
		}
		return Object.prototype.hasOwnProperty.call(destinationExistsByPath, normalizedDestination)
			? destinationExistsByPath[normalizedDestination]
			: null;
	}

	function applyConfigureModeDecision(
		destinationKind: ConfigureDestinationKind,
		destinationPath: string,
		destinationExists: boolean | null,
		options: { defaultToHpmOnInstall?: boolean } = {}
	) {
		const selectedVersion = draft.version || requestedVersion;
		const decision = resolveConfigureMode({
			currentMode: mode,
			editContext: effectiveEditContext,
			pluginId: plugin.id,
			packageFile: draft.packageFile,
			selectedVersion,
			destinationKind,
			destinationPath,
			destinationExists,
			hpmDestination: hpmPluginDestination,
			selectedInstallIds: draft.selectedInstallIds,
			targets
		});

		if (decision.pending) return;

		if (decision.mode === 'edit') {
			editDestinationOverride = decision.effectiveDestination;
			if (decision.target) {
				effectiveEditContext = {
					pluginId: decision.target.pluginId,
					installId: decision.target.installId,
					packageFile: decision.target.packageFile,
					currentVersion:
						decision.target.resolvedVersion ?? decision.target.artifactVersion ?? draft.version
				};
			}
		} else {
			editDestinationOverride = '';
			if (options.defaultToHpmOnInstall && hpmPluginDestination) {
				draft.destinationChoice = destinationChoiceForPath(hpmPluginDestination);
				draft.customDestination = hpmPluginDestination;
				scheduleLivePathValidation(previewTextForDestination(hpmPluginDestination));
			}
		}

		if (mode !== decision.mode) {
			mode = decision.mode;
			onModeChange?.(decision.mode);
			scheduleDestinationPreflight(
				decision.mode === 'edit'
					? decision.effectiveDestination
					: hpmPluginDestination || destinationPath,
				false
			);
		}
	}

	function scheduleHpmFolderPreflight() {
		const repositoryUrl = plugin.repositoryUrl?.trim();
		if (!hpmPluginDestination || !repositoryUrl) {
			hpmPluginFolderExists = null;
			return;
		}
		if (hpmFolderPreflightTimeout !== null) window.clearTimeout(hpmFolderPreflightTimeout);
		hpmPluginFolderExists = null;
		hpmFolderPreflightTimeout = window.setTimeout(() => {
			hpmFolderPreflightTimeout = null;
			void preflightPluginDestination({
				destinationPath: hpmPluginDestination,
				repositoryUrl,
				packageFile: draft.packageFile || plugin.packageFile || packageFiles[0] || ''
			})
				.then((result) => {
					const exists = result.exists ?? (result.entries.length > 0 || result.state !== 'empty');
					hpmPluginFolderExists = exists;
					destinationExistsByPath[normalizeConfigurePath(hpmPluginDestination)] = exists;
				})
				.catch(() => {
					hpmPluginFolderExists = null;
					destinationExistsByPath[normalizeConfigurePath(hpmPluginDestination)] = null;
				});
		}, 350);
	}

	function scheduleDestinationPreflight(explicitDestination?: string, reconcileMode = false) {
		const destination = (explicitDestination ?? requestedDestination).trim();
		if (!destination || !plugin.repositoryUrl) {
			if (destinationPreflightTimeout !== null) window.clearTimeout(destinationPreflightTimeout);
			destinationPreflightTimeout = null;
			destinationPreflightRequest++;
			destinationPreflight = null;
			destinationPreflightStatus = 'idle';
			destinationPreflightError = '';
			archiveExistingContents = false;
			destinationExistsByPath[normalizeConfigurePath(destination)] = null;
			return;
		}
		if (destinationPreflightTimeout !== null) window.clearTimeout(destinationPreflightTimeout);
		destinationPreflightStatus = 'checking';
		destinationPreflightError = '';
		destinationExistsByPath[normalizeConfigurePath(destination)] = null;
		const requestId = ++destinationPreflightRequest;
		destinationPreflightTimeout = window.setTimeout(() => {
			destinationPreflightTimeout = null;
			void preflightPluginDestination({
				destinationPath: destination,
				repositoryUrl: plugin.repositoryUrl!,
				packageFile: draft.packageFile
			})
				.then((result) => {
					if (requestId !== destinationPreflightRequest) return;
					destinationPreflight = result;
					destinationPreflightStatus = 'ready';
					archiveExistingContents = result.state === 'unknown';
					const exists = result.exists ?? (result.entries.length > 0 || result.state !== 'empty');
					destinationExistsByPath[normalizeConfigurePath(destination)] = exists;
					if (
						hpmPluginDestination &&
						normalizeConfigurePath(hpmPluginDestination) === normalizeConfigurePath(destination)
					) {
						hpmPluginFolderExists = exists;
					}
					if (reconcileMode) {
						applyConfigureModeDecision(destinationKindForPath(destination), destination, exists);
					}
				})
				.catch((error) => {
					if (requestId !== destinationPreflightRequest) return;
					destinationPreflight = null;
					destinationPreflightStatus = 'error';
					destinationPreflightError =
						error instanceof Error ? error.message : 'Destination preflight failed.';
					archiveExistingContents = false;
					destinationExistsByPath[normalizeConfigurePath(destination)] = null;
				});
		}, 250);
	}

	function scheduleLivePathValidation(explicitText?: string) {
		const installId =
			(effectiveEditContext ?? editContext)?.installId ??
			draft.selectedInstallIds[0] ??
			installs[0]?.id;
		const pluginId = plugin?.id;
		const text = explicitText ?? installPreviewText;
		if (!pluginId || !installId || !text.trim()) {
			if (livePathValidationTimeout !== null) window.clearTimeout(livePathValidationTimeout);
			livePathValidationTimeout = null;
			livePathValidationRequest++;
			liveMissingPaths = [];
			liveMissingPathValues = [];
			livePathValidationState = 'idle';
			livePathValidationValue = '';
			return;
		}
		let parsedConfig: Record<string, unknown> | null = null;
		try {
			const parsed = JSON.parse(text) as unknown;
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				parsedConfig = parsed as Record<string, unknown>;
			}
		} catch {
			if (livePathValidationTimeout !== null) window.clearTimeout(livePathValidationTimeout);
			livePathValidationTimeout = null;
			livePathValidationRequest++;
			liveMissingPaths = [];
			liveMissingPathValues = [];
			livePathValidationState = 'idle';
			livePathValidationValue = '';
			return;
		}
		const semanticPathValue =
			typeof parsedConfig?.hpath === 'string'
				? parsedConfig.hpath
				: typeof parsedConfig?.path === 'string'
					? parsedConfig.path
					: Array.isArray(parsedConfig?.env)
						? parsedConfig.env
								.filter(
									(entry): entry is Record<string, unknown> =>
										!!entry && typeof entry === 'object' && !Array.isArray(entry)
								)
								.find((entry) => typeof entry.HOUDINI_PATH === 'string')?.HOUDINI_PATH
						: '';
		const normalizedPathValue = String(semanticPathValue ?? '').trim();
		if (!normalizedPathValue) {
			if (livePathValidationTimeout !== null) window.clearTimeout(livePathValidationTimeout);
			livePathValidationTimeout = null;
			livePathValidationRequest++;
			liveMissingPaths = [];
			liveMissingPathValues = [];
			livePathValidationState = 'idle';
			livePathValidationValue = '';
			return;
		}
		if (livePathValidationValue === normalizedPathValue) return;
		livePathValidationValue = normalizedPathValue;
		livePathValidationState = 'validating';
		if (livePathValidationTimeout !== null) window.clearTimeout(livePathValidationTimeout);
		const requestId = ++livePathValidationRequest;
		livePathValidationTimeout = window.setTimeout(() => {
			livePathValidationTimeout = null;
			void Promise.resolve(
				runHoudiniPluginAction({
					action: 'validate-config-paths',
					pluginId,
					installId,
					configText: text
				})
			)
				.then((result) => {
					if (requestId !== livePathValidationRequest) return;
					liveMissingPaths = result?.missingPaths ?? [];
					liveMissingPathValues = result?.missingPathValues ?? result?.missingPaths ?? [];
					livePathValidationState = 'ready';
				})
				.catch(() => {
					if (requestId !== livePathValidationRequest) return;
					liveMissingPaths = [];
					liveMissingPathValues = [];
					livePathValidationState = 'ready';
				});
		}, 350);
	}

	function resetDraft() {
		const activeEditContext = effectiveEditContext ?? editContext;
		const existingSource =
			mode === 'edit'
				? activeEditContext
					? (targets.find(
							(target: ActivationTarget) =>
								target.pluginId === plugin.id &&
								target.installId === activeEditContext.installId &&
								target.packageFile === (activeEditContext.packageFile ?? draft.packageFile)
						)?.sourcePaths?.[0] ??
						existingPluginPathOptions[0] ??
						hpmPluginDestination)
					: hpmPluginDestination
				: hpmPluginDestination;
		const packageFile =
			mode === 'edit'
				? (activeEditContext?.packageFile ?? plugin.packageFile ?? packageFiles[0] ?? '')
				: (plugin.packageFile ?? packageFiles[0] ?? '');
		const manifestText = plugin.manifestPreflight?.[packageFile]?.content ?? '';
		const configuredDestination =
			mode === 'install'
				? hpmPluginDestination
				: configuredPluginDestination(manifestText, evaluatedVariables, existingSource ?? '');
		if (mode === 'edit') {
			const editVersion = versions.find(
				(version) => version.value === activeEditContext?.currentVersion
			);
			showNonTaggedCommits = editVersion?.kind === 'commit';
		}
		const currentVersion =
			mode === 'edit'
				? (visibleVersions.find((version) => version.value === activeEditContext?.currentVersion)
						?.value ??
					activeEditContext?.currentVersion ??
					'')
				: '';
		const baselineDestinationChoice = destinationChoiceForPath(configuredDestination);
		const baselineManifestConfig = parseManifestObject(manifestText);
		draft = {
			packageFile,
			version:
				mode === 'edit'
					? currentVersion || visibleVersions[0]?.value || ''
					: (visibleVersions[0]?.value ?? ''),
			selectedInstallIds:
				mode === 'edit' && activeEditContext?.installId ? [activeEditContext.installId] : [],
			destinationChoice: baselineDestinationChoice,
			customDestination: configuredDestination,
			manifestText,
			manifestTextInitial: manifestText,
			openInstalledFolder: false,
			openInstalledConfig: false
		};
		if (initialConfigureState?.draft) {
			draft = { ...initialConfigureState.draft };
		}
		if (mode === 'edit') {
			includeHpmMetadata =
				typeof baselineManifestConfig?.hpm === 'object' &&
				baselineManifestConfig.hpm !== null &&
				!Array.isArray(baselineManifestConfig.hpm);
			hpmMetadataChanged = false;
		}
		manifestDestination = initialConfigureState?.manifestDestination ?? configuredDestination;
		resetManifestCorrection(draft.manifestText, manifestDestination);
		resetManifestEditMode(draft.manifestText);
		if (initialConfigureState) {
			includeHpmMetadata = initialConfigureState.includeHpmMetadata;
			hpmMetadataChanged = initialConfigureState.hpmMetadataChanged;
			manifestEditMode = initialConfigureState.manifestEditMode;
			versionQuery = initialConfigureState.versionQuery ?? '';
			showNonTaggedCommits = initialConfigureState.showNonTaggedCommits ?? false;
			applyConfigPreviewOpen = initialConfigureState.applyConfigPreviewOpen ?? false;
			manifestFixState.applyJsonSyntaxFix =
				initialConfigureState.manifestFixState.applyJsonSyntaxFix &&
				Boolean(manifestFixState.jsonSyntaxFixText);
			manifestFixState.applyAddPathFix = initialConfigureState.manifestFixState.applyAddPathFix;
			manifestFixState.applySourcePathFix =
				initialConfigureState.manifestFixState.applySourcePathFix;
			manifestFixState.sourcePathFixPath = initialConfigureState.manifestFixState.sourcePathFixPath;
			manifestFixState.applyPathAliasFix = initialConfigureState.manifestFixState.applyPathAliasFix;
			manifestFixState.applyPathAliasLocationFix =
				initialConfigureState.manifestFixState.applyPathAliasLocationFix;
			manifestFixState.migrateLegacyPath = initialConfigureState.manifestFixState.migrateLegacyPath;
			manifestFixState.legacyPathAlias = initialConfigureState.manifestFixState.legacyPathAlias;
		}
		if (mode === 'edit') {
			const startupDestination =
				draft.destinationChoice === 'custom'
					? draft.customDestination.trim()
					: draft.destinationChoice.trim();
			if (configuredDestinationIsMissing(startupDestination || configuredDestination)) {
				mode = 'install';
				editDestinationOverride = '';
				draft.destinationChoice = 'custom';
				draft.customDestination = startupDestination || configuredDestination;
				onModeChange?.('install');
			}
		}
		initialPackageFile = packageFile;
		initialDraftVersion =
			mode === 'edit'
				? currentVersion || visibleVersions[0]?.value || ''
				: (visibleVersions[0]?.value ?? '');
		initialSelectedInstallIds =
			mode === 'edit' && activeEditContext?.installId ? [activeEditContext.installId] : [];
		initialDestinationChoice = baselineDestinationChoice;
		initialCustomDestination = configuredDestination;
		initialIncludeHpmMetadata =
			mode === 'edit'
				? typeof baselineManifestConfig?.hpm === 'object' &&
					baselineManifestConfig.hpm !== null &&
					!Array.isArray(baselineManifestConfig.hpm)
				: true;
		initialManifestConfig = baselineManifestConfig
			? (JSON.parse(JSON.stringify(baselineManifestConfig)) as Record<string, unknown>)
			: null;
		initialApplySourcePathFix = false;
		initialApplyPathAliasFix = false;
		initialApplyPathAliasLocationFix = false;
		initialMigrateLegacyPath = false;
		scheduleLivePathValidation(draft.manifestText);
		scheduleHpmFolderPreflight();
		scheduleDestinationPreflight(
			draft.destinationChoice === 'custom' ? draft.customDestination : draft.destinationChoice,
			false
		);
	}

	function selectPackageFile(packageFile: string) {
		const manifestText = plugin.manifestPreflight?.[packageFile]?.content ?? '';
		const configuredDestination = configuredPluginDestination(
			manifestText,
			evaluatedVariables,
			requestedDestination
		);
		draft = {
			...draft,
			packageFile,
			manifestText,
			manifestTextInitial: manifestText,
			destinationChoice: destinationChoiceForPath(configuredDestination),
			customDestination: configuredDestination
		};
		manifestDestination = configuredDestination;
		resetManifestCorrection(manifestText, configuredDestination);
		resetManifestEditMode(manifestText);
		scheduleDestinationPreflight(configuredDestination);
	}

	function updateManifestText(manifestText: string, preserveFixChoices = false) {
		draft.manifestText = manifestText;
		resetManifestCorrection(manifestText, requestedDestination, preserveFixChoices);
		scheduleLivePathValidation(manifestText);
	}

	function updateManifestConfig(nextConfig: Record<string, unknown>) {
		if (!effectiveManifestConfig) return;
		const hadUnrecognizedConfig = manifestIssues.some(
			(issue) => issue.code === 'unrecognized-config'
		);
		const nextHasPathValue =
			['path', 'hpath', 'HOUDINI_PATH'].some((key) =>
				Object.prototype.hasOwnProperty.call(nextConfig, key)
			) ||
			(Array.isArray(nextConfig.env)
				? nextConfig.env.some(
						(entry) =>
							!!entry &&
							typeof entry === 'object' &&
							Object.prototype.hasOwnProperty.call(entry, 'HOUDINI_PATH')
					)
				: !!nextConfig.env &&
					typeof nextConfig.env === 'object' &&
					Object.prototype.hasOwnProperty.call(nextConfig.env, 'HOUDINI_PATH'));
		const nextText = updatePackageConfigText(
			effectiveManifestInspectionText,
			effectiveManifestConfig,
			nextConfig
		);
		updateManifestText(nextText, true);
		manifestFixState.applyAddPathFix = hadUnrecognizedConfig && nextHasPathValue;
	}

	function setManifestEditMode(nextMode: ManifestEditMode) {
		if (nextMode === 'manual') {
			manifestEditMode = 'manual';
			return;
		}

		if (!parseManifestObject(draft.manifestText)) {
			manifestEditMode = 'controls';
			return;
		}

		manifestEditMode = 'controls';
	}

	function resetManifestChanges() {
		draft.manifestText = draft.manifestTextInitial;
		draft.destinationChoice = destinationChoiceForPath(manifestDestination);
		draft.customDestination = manifestDestination;
		const initialConfig = parseManifestObject(draft.manifestTextInitial);
		includeHpmMetadata =
			mode === 'edit'
				? typeof initialConfig?.hpm === 'object' &&
					initialConfig.hpm !== null &&
					!Array.isArray(initialConfig.hpm)
				: true;
		hpmMetadataChanged = false;
		manifestFixState.applyHpmMetadataRefresh = false;
		resetManifestCorrection(draft.manifestTextInitial, requestedDestination);
		resetManifestEditMode(draft.manifestTextInitial);
		manifestFixState.applyPathAliasLocationFix = false;
		manifestFixState.migrateLegacyPath = false;
	}

	function resetManifestCorrection(
		manifestText: string,
		defaultHpath: string,
		preserveFixChoices = false
	) {
		const parsedConfig = parseManifestObject(manifestText);
		const previousState = preserveFixChoices ? manifestFixState : null;
		const jsonSyntaxFix = fixBasicJsonSyntax(manifestText);
		manifestConfig = parsedConfig;
		const correctionContext = manifestCorrectionContext(draft.packageFile);
		manifestFixState = createConfigFixState(parsedConfig ?? {}, {
			defaultHpath,
			...correctionContext,
			jsonSyntaxFixText: jsonSyntaxFix.fixed ? jsonSyntaxFix.text : '',
			jsonSyntaxFixIssueText: jsonSyntaxFix.fixed
				? 'The corrected manifest is not valid JSON.'
				: '',
			...manifestCorrectionContext(draft.packageFile)
		});
		if (!previousState) return;
		manifestFixState.applyHpmMetadataRefresh =
			previousState.applyHpmMetadataRefresh && manifestFixState.staleHpmMetadata;
		manifestFixState.applySourcePathFix =
			previousState.applySourcePathFix && manifestFixState.sourcePathFixCandidates.length > 0;
		manifestFixState.sourcePathFixPath = manifestFixState.sourcePathFixCandidates.includes(
			previousState.sourcePathFixPath
		)
			? previousState.sourcePathFixPath
			: (manifestFixState.sourcePathFixCandidates[0] ?? '');
		manifestFixState.applyPathAliasFix =
			previousState.applyPathAliasFix && Boolean(manifestFixState.pathAliasConflict);
		manifestFixState.applyPathAliasLocationFix =
			previousState.applyPathAliasLocationFix && Boolean(manifestFixState.pathAliasLocationIssue);
		manifestFixState.migrateLegacyPath =
			previousState.migrateLegacyPath &&
			Object.prototype.hasOwnProperty.call(parsedConfig ?? {}, 'path');
		manifestFixState.applyJsonSyntaxFix =
			previousState.applyJsonSyntaxFix && Boolean(manifestFixState.jsonSyntaxFixText);
		manifestFixState.applyAddPathFix =
			previousState.applyAddPathFix &&
			Boolean(
				manifestFixState.config.path === undefined &&
				manifestFixState.config.hpath === undefined &&
				manifestFixState.config.HOUDINI_PATH === undefined
			);
		manifestFixState.legacyPathAlias = previousState.legacyPathAlias;
		manifestFixState.pathAliasResolution = previousState.pathAliasResolution;
	}

	function resetManifestEditMode(manifestText: string) {
		if (manifestText.trim() && !parseManifestObject(manifestText)) {
			manifestEditMode = 'controls';
			return;
		}
		manifestEditMode = 'controls';
	}

	function parseManifestObject(manifestText: string): Record<string, unknown> | null {
		if (!manifestText.trim()) return null;
		try {
			const parsed = JSON.parse(manifestText) as unknown;
			return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
				? (parsed as Record<string, unknown>)
				: null;
		} catch {
			return null;
		}
	}

	function isConfigObject(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function hasNonEmptyStringValue(value: unknown): boolean {
		if (typeof value === 'string') return Boolean(value.trim());
		if (Array.isArray(value)) return value.some(hasNonEmptyStringValue);
		if (isConfigObject(value)) {
			return Object.entries(value).some(
				([key, entry]) => key !== 'method' && hasNonEmptyStringValue(entry)
			);
		}
		return false;
	}

	function manifestCorrectionContext(packageFile: string) {
		const relevantTargets: ActivationTarget[] = targets.filter(
			(target: ActivationTarget) =>
				target.pluginId === plugin.id && target.packageFile === packageFile
		);
		const pathAliasConflict = relevantTargets.find(
			(target: ActivationTarget) => target.pathAliasConflict
		)?.pathAliasConflict;
		const pathAliasLocationIssue = relevantTargets.find(
			(target: ActivationTarget) => target.pathAliasLocationIssue
		)?.pathAliasLocationIssue;
		const undefinedVariableReferences = [
			...new Set(
				relevantTargets.flatMap(
					(target: ActivationTarget) => target.undefinedVariableReferences ?? []
				)
			)
		];
		const staleHpmMetadata = relevantTargets.some(
			(target: ActivationTarget) => target.hpmMetadataStale || target.hpmMetadataInvalid
		);
		const sourcePathFixCandidates = [
			...new Set(
				targets
					.filter(
						(target: ActivationTarget) =>
							target.pluginId === plugin.id &&
							target.packageFile === packageFile &&
							!relevantTargets.some((item) => item.packagePath === target.packagePath)
					)
					.flatMap((target: ActivationTarget) => target.sourcePaths ?? [])
					.filter(Boolean)
			)
		];

		return {
			pathAliasConflict,
			pathAliasLocationIssue,
			undefinedVariableReferences,
			staleHpmMetadata,
			sourcePathFixCandidates,
			migrateLegacyPath:
				relevantTargets.some((target: ActivationTarget) => target.usesLegacyPath) || undefined
		};
	}

	function toggleNonTaggedCommits(checked: boolean) {
		showNonTaggedCommits = checked;
		if (
			!checked &&
			versions.find((version: InstallVersionOption) => version.value === draft.version)?.kind ===
				'commit'
		) {
			draft.version =
				versions.find((version: InstallVersionOption) => version.kind === 'tag')?.value ?? '';
			if (
				mode === 'edit' &&
				(effectiveEditContext ?? editContext)?.currentVersion !== draft.version
			) {
				mode = 'install';
				onModeChange?.('install');
			}
		}
	}

	function selectVersion(version: string) {
		draft.version = version;
		const editTarget =
			mode === 'edit' && (effectiveEditContext ?? editContext)
				? targetForInstall((effectiveEditContext ?? editContext)?.installId ?? '')
				: undefined;
		if (mode === 'edit' && (!editTarget || !selectedVersionMatchesTarget(version, editTarget))) {
			editDestinationOverride = '';
			mode = 'install';
			onModeChange?.('install');
			if (hpmPluginDestination) {
				draft.destinationChoice = destinationChoiceForPath(hpmPluginDestination);
				draft.customDestination = hpmPluginDestination;
				scheduleLivePathValidation(previewTextForDestination(hpmPluginDestination));
				scheduleDestinationPreflight(hpmPluginDestination, true);
			}
			return;
		}
		const destinationPath =
			draft.destinationChoice === 'custom'
				? draft.customDestination.trim()
				: draft.destinationChoice;
		const destinationKind = destinationKindForPath(destinationPath);
		const destinationExists = knownDestinationExists(destinationPath);
		if (destinationExists === null) {
			scheduleDestinationPreflight(destinationPath, true);
		}
		applyConfigureModeDecision(destinationKind, destinationPath, destinationExists, {
			defaultToHpmOnInstall: mode === 'edit'
		});
	}

	function closeDialog() {
		if (installState === 'working') return;
		onClose();
	}

	function cancelInstallation() {
		if (installState !== 'working') return;
		onCancel();
	}

	function toggleInstallTarget(installId: string, checked: boolean) {
		draft.selectedInstallIds = checked
			? [...new Set([...draft.selectedInstallIds, installId])]
			: draft.selectedInstallIds.filter((id) => id !== installId);
	}

	function setAllInstallTargets(selected: boolean) {
		draft.selectedInstallIds = selected
			? installs.map((install: HoudiniInstall) => install.id)
			: [];
	}

	function activateCustomDestination() {
		draft.destinationChoice = 'custom';
		scheduleLivePathValidation(previewTextForDestination(draft.customDestination));
		scheduleDestinationPreflight(draft.customDestination, true);
	}

	function previewTextForDestination(destination: string): string {
		if (manifestEditMode === 'controls' && manifestConfig) {
			if (manifestFixState.applyAddPathFix) {
				const sourceText =
					manifestFixState.applyJsonSyntaxFix && manifestFixState.jsonSyntaxFixText
						? manifestFixState.jsonSyntaxFixText
						: draft.manifestText;
				return correctedConfigText(manifestFixState, destination, sourceText, true);
			}
			if (manifestFixState.applyJsonSyntaxFix && manifestFixState.jsonSyntaxFixText) {
				return manifestFixState.jsonSyntaxFixText;
			}
			return correctedConfigText(manifestFixState, destination, draft.manifestText, true);
		}
		return draft.manifestText;
	}

	function changeDestination(destinationChoice: string) {
		draft.destinationChoice = destinationChoice;
		const destinationPath =
			destinationChoice === 'custom' ? draft.customDestination : destinationChoice;
		scheduleLivePathValidation(previewTextForDestination(destinationPath));
		scheduleDestinationPreflight(destinationPath, true);
		const destinationExists = knownDestinationExists(destinationPath);
		if (destinationExists !== null) {
			applyConfigureModeDecision(
				destinationKindForPath(destinationPath),
				destinationPath,
				destinationExists
			);
		}
	}

	function resetCustomDestination() {
		draft.destinationChoice = 'custom';
		draft.customDestination = manifestDestination;
		scheduleLivePathValidation(previewTextForDestination(manifestDestination));
		scheduleDestinationPreflight(manifestDestination, true);
	}

	async function openHpmPluginFolder() {
		const installId = installs[0]?.id;
		if (!installId || hpmFolderActionState === 'working') return;

		hpmFolderActionState = 'working';
		hpmFolderActionMessage = '';
		try {
			const request = {
				action: 'open-hpm-plugin-folder',
				pluginId: plugin.id,
				installId
			} satisfies Parameters<typeof runHoudiniPluginAction>[0];
			const result = await runHoudiniPluginAction(request);
			hpmFolderActionState = 'success';
			hpmPluginFolderExists = result.folderExists ?? hpmPluginFolderExists;
		} catch (error) {
			hpmFolderActionState = 'error';
			hpmFolderActionMessage = error instanceof Error ? error.message : String(error);
		}
	}

	function targetForInstall(installId: string) {
		return targets.find(
			(target: ActivationTarget) => target.pluginId === plugin.id && target.installId === installId
		);
	}

	type BadgeTextSegment = {
		text: string;
		badge: boolean;
	};

	function badgeTextSegments(text: string): BadgeTextSegment[] {
		const pattern =
			/\$[A-Za-z_][A-Za-z0-9_]*|\bhpath\b|\bHOUDINI_PATH\b|\bpath\b|[A-Za-z]:[\\/][^\s]+|\b[v]?\d+(?:\.\d+)*\b|[^\s:;,]+\.json\b/g;
		const segments: BadgeTextSegment[] = [];
		let offset = 0;
		for (const match of text.matchAll(pattern)) {
			const start = match.index;
			if (start > offset) {
				segments.push({ text: text.slice(offset, start), badge: false });
			}
			segments.push({ text: match[0], badge: true });
			offset = start + match[0].length;
		}
		if (offset < text.length) segments.push({ text: text.slice(offset), badge: false });
		return segments;
	}

	function manifestIssueController(issueCode: string): ConfigControllerId {
		switch (issueCode) {
			case 'path-alias-location':
				return 'path-alias-location';
			case 'path-alias-conflict':
				return 'path-alias-conflict';
			case 'deprecated-path':
				return 'deprecated-path';
			case 'missing-source':
			case 'removed-hpm-source':
				return 'source-path-fix';
			case 'undefined-variable-reference':
				return 'undefined-variable';
			case 'invalid-json':
			case 'non-object':
			case 'unrecognized-config':
			case 'manifest-too-large':
			case 'known-issue':
				return 'manifest-editor';
			default:
				return 'manifest-editor';
		}
	}

	function generatedWarningController(warning: string): ConfigControllerId {
		if (/source|path/i.test(warning)) return 'source-path-fix';
		return 'plugin-destination';
	}

	function currentVersionLabel(installId: string) {
		const target = targetForInstall(installId);
		if (!target || target.status === 'missing') return 'Not installed';
		return target.artifactVersion ?? 'Installed, version unknown';
	}

	function isSameVersion(installId: string) {
		const currentVersion = targetForInstall(installId)?.artifactVersion;
		return Boolean(
			currentVersion &&
			requestedVersion &&
			compareVersionLabels(currentVersion, requestedVersion) === 0
		);
	}

	function requestSubmitInstall() {
		if (
			configurePageHasIssues ||
			livePathValidationState === 'validating' ||
			livePathValidationTimeout !== null ||
			destinationPreflightStatus === 'checking' ||
			destinationPreflightStatus === 'error' ||
			destinationPreflight?.state === 'unknown'
		) {
			applyConfigPreviewOpen = true;
			return;
		}
		submitInstall();
	}

	function confirmApplyConfig() {
		if (
			livePathValidationState === 'validating' ||
			destinationPreflightStatus === 'checking' ||
			destinationPreflightStatus === 'error' ||
			(destinationPreflight?.state === 'unknown' && !archiveExistingContents) ||
			!canInstall
		)
			return;
		applyConfigPreviewOpen = false;
		submitInstall();
	}

	function submitInstall() {
		if (!canInstall) return;

		const installIds = installs
			.filter((install: HoudiniInstall) => draft.selectedInstallIds.includes(install.id))
			.map((install: HoudiniInstall) => install.id);
		const correctedTextBase =
			manifestEditMode === 'controls'
				? manifestFixState.applyJsonSyntaxFix
					? effectiveManifestInspectionText
					: manifestConfig
						? manifestPreviewText
						: draft.manifestText
				: draft.manifestText;
		const correctedText = includeHpmMetadata
			? manifestFixState.applyHpmMetadataRefresh && mode === 'edit'
				? refreshHpmMetadataPreviewText(correctedTextBase, {
						managed: true,
						repository: plugin.repositoryUrl ?? '',
						version:
							targetForInstall((effectiveEditContext ?? editContext)?.installId ?? '')
								?.resolvedVersion ??
							(effectiveEditContext ?? editContext)?.currentVersion ??
							requestedVersion,
						...(targetForInstall((effectiveEditContext ?? editContext)?.installId ?? '')
							?.resolvedCommit
							? {
									resolvedCommit: targetForInstall(
										(effectiveEditContext ?? editContext)?.installId ?? ''
									)?.resolvedCommit
								}
							: {}),
						...(targetForInstall((effectiveEditContext ?? editContext)?.installId ?? '')
							?.payloadPath
							? {
									resolvedPath: targetForInstall(
										(effectiveEditContext ?? editContext)?.installId ?? ''
									)?.payloadPath
								}
							: {})
					})
				: mergeHpmMetadataPreviewText(correctedTextBase, {
						managed: true,
						repository: plugin.repositoryUrl ?? '',
						version: requestedVersion,
						...(plugin.pinnedCommit ? { approvedCommit: plugin.pinnedCommit } : {}),
						...(plugin.manifestBlobSha ? { approvedManifestBlobSha: plugin.manifestBlobSha } : {})
					})
			: removeHpmMetadataPreviewText(correctedTextBase);
		const hasCorrectedManifest =
			draft.manifestText !== draft.manifestTextInitial ||
			(manifestEditMode === 'controls' && Boolean(correctedText !== draft.manifestText));
		const selection: InstallDialogSelection = {
			packageFile: draft.packageFile,
			version: requestedVersion,
			installIds,
			destinationPath: requestedDestination,
			includeHpmMetadata,
			generatedConfigText: installPreviewText,
			...(destinationPreflight?.state === 'known-git'
				? {
						existingContentsAction: 'adopt-known-git' as const,
						destinationFingerprint: destinationPreflight.fingerprint
					}
				: destinationPreflight?.state === 'unknown'
					? archiveExistingContents
						? {
								existingContentsAction: 'archive' as const,
								destinationFingerprint: destinationPreflight.fingerprint,
								archiveId: destinationPreflight.archivePlan?.archiveId
							}
						: { destinationFingerprint: destinationPreflight.fingerprint }
					: destinationPreflight
						? { destinationFingerprint: destinationPreflight.fingerprint }
						: {}),
			...(hasCorrectedManifest ? { correctedConfigText: correctedText } : {})
		};
		const options: InstallDialogOptions = {
			openInstalledFolder: draft.openInstalledFolder,
			openInstalledConfig: draft.openInstalledConfig
		};

		void onInstall(selection, options);
	}

	function shortSha(value: string) {
		return value.slice(0, 7);
	}

	function versionDisplayLabel(value: string) {
		return visibleVersions.find((version: InstallVersionOption) => version.value === value)
			?.kind === 'commit'
			? shortSha(value)
			: value;
	}

	function formatVersionDate(value: string) {
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		const months = [
			'JAN',
			'FEB',
			'MAR',
			'APR',
			'MAY',
			'JUN',
			'JUL',
			'AUG',
			'SEP',
			'OCT',
			'NOV',
			'DEC'
		];
		return `${String(date.getUTCDate()).padStart(2, '0')} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
	}

	function formatVersionDateTitle(value: string) {
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		const dateLabel = formatVersionDate(value);
		const hours = String(date.getUTCHours()).padStart(2, '0');
		const minutes = String(date.getUTCMinutes()).padStart(2, '0');
		const seconds = String(date.getUTCSeconds()).padStart(2, '0');
		return `${dateLabel} ${hours}:${minutes}:${seconds}`;
	}

	function versionUrl(version: InstallVersionOption) {
		if (version.url) return version.url;
		if (!plugin.repositoryUrl) return null;
		return version.kind === 'tag'
			? `${plugin.repositoryUrl}/releases/tag/${encodeURIComponent(version.value)}`
			: `${plugin.repositoryUrl}/commit/${encodeURIComponent(version.value)}`;
	}

	function openVersionUrl(version: InstallVersionOption) {
		const url = versionUrl(version);
		if (url) window.open(url, '_blank', 'noopener,noreferrer');
	}
</script>

<div
	class={[
		'install-dialog-root',
		{
			'issues-dialog-backdrop': presentation === 'dialog',
			'install-page-shell': presentation === 'page'
		}
	]}
>
	{#if presentation === 'dialog'}
		<button
			type="button"
			class="issues-dialog-dismiss"
			aria-label="Close install configuration dialog"
			disabled={installState === 'working'}
			onclick={closeDialog}
		></button>
	{/if}
	<dialog
		open
		class={['issues-dialog install-dialog', { 'install-page-dialog': presentation === 'page' }]}
		aria-labelledby="install-dialog-title"
		aria-describedby="install-dialog-description"
		aria-busy={installState === 'working'}
	>
		<div class="issues-dialog-header">
			<div class="install-dialog-title-row">
				{#if plugin.repositoryUrl}
					<a
						class="install-dialog-github-link"
						href={plugin.repositoryUrl}
						target="_blank"
						rel="external noopener noreferrer"
						aria-label={`Open ${plugin.name} on GitHub`}
					>
						<GithubLogo size={18} aria-hidden="true" />
					</a>
				{/if}
				<h2 id="install-dialog-title">
					{mode === 'edit'
						? `Apply config for ${plugin.name}`
						: presentation === 'page'
							? `Configure ${plugin.name}`
							: `Install ${plugin.name}`}
				</h2>
			</div>
			<div class="install-dialog-header-controls">
				<div class="install-dialog-actions">
					{#if installState === 'working'}
						<button type="button" class="dialog-secondary-button" onclick={cancelInstallation}>
							{mode === 'edit' ? 'Cancel apply' : 'Cancel installation'}
						</button>
					{:else if presentation === 'dialog'}
						<button type="button" class="dialog-secondary-button" onclick={closeDialog}
							>Close</button
						>
					{/if}
					<div class="install-dialog-primary-action" data-testid="install-primary-action">
						{#if livePathValidationState === 'validating'}
							<span
								class="apply-config-button-spinner"
								role="status"
								aria-label="Path value validation running"
							></span>
						{/if}
						{#if !canInstall}
							<button
								type="button"
								class="install-blocked-action-hover"
								tabindex="-1"
								aria-label="Why action is blocked"
								onclick={() => (applyConfigPreviewOpen = true)}
								onpointerenter={() => (hoveredConfigController = 'config-issues')}
								onpointerleave={() => {
									if (hoveredConfigController === 'config-issues') hoveredConfigController = null;
								}}
							></button>
						{/if}
						<button
							type="button"
							class={[
								'dialog-primary-button',
								{ 'apply-config-warning-button': configurePageHasIssues }
							]}
							disabled={!canInstall}
							onclick={requestSubmitInstall}
						>
							{#if mode === 'edit'}
								<Pencil size={15} strokeWidth={2} aria-hidden="true" />
							{:else}
								<Download size={15} strokeWidth={2} aria-hidden="true" />
							{/if}
							{mode === 'edit' ? 'Apply config' : 'Install plugin'}
						</button>
					</div>
				</div>
			</div>
		</div>
		<div class="install-dialog-layout">
			<aside
				class={[
					'version-panel',
					{ 'hpm-controller-highlight': hoveredConfigController === 'package-version' }
				]}
				aria-labelledby="install-version-label"
			>
				<div class="version-panel-heading">
					<div>
						<span class="install-dialog-kicker">Version</span>
						<strong id="install-version-label"
							>{selectedVersion?.label ?? selectedVersion?.value ?? 'Choose a version'}</strong
						>
						{#if selectedVersion?.date}
							<span
								class="version-release-date"
								title={formatVersionDateTitle(selectedVersion.date)}
							>
								{formatVersionDate(selectedVersion.date)}
							</span>
						{/if}
					</div>
					<div class="version-panel-badges">
						{#if selectedVersion?.isLatest}<span class="version-latest-marker">Latest</span>{/if}
						{#if selectedVersion?.isInstalled}<span class="version-installed-marker">Installed</span
							>{/if}
					</div>
				</div>
				<label class="version-filter">
					<span>Filter versions</span>
					<input
						type="search"
						aria-label="Filter available versions"
						placeholder="Search labels or values"
						bind:value={versionQuery}
						disabled={installState === 'working'}
					/>
				</label>
				<div
					id="install-version-options"
					class="version-select-menu"
					role="listbox"
					aria-label="Available versions"
				>
					{#if filteredVersions.length === 0}
						<p class="version-filter-empty">No versions match this filter.</p>
					{:else}
						{#each filteredVersions as version (version.value)}
							<div class="version-select-row">
								{#if versionUrl(version)}
									<button
										type="button"
										class="version-source-link"
										aria-label={`Open ${version.label ?? version.value} on GitHub`}
										title={`Open ${version.kind === 'tag' ? 'tag or release' : 'commit'} on GitHub`}
										onclick={() => openVersionUrl(version)}
									>
										{#if version.kind === 'tag'}
											<Tag size={14} strokeWidth={1.8} aria-hidden="true" />
										{:else}
											<GitCommitHorizontal size={14} strokeWidth={1.8} aria-hidden="true" />
										{/if}
									</button>
								{/if}
								<button
									type="button"
									class={[
										'version-select-option',
										{ 'is-selected': version.value === requestedVersion }
									]}
									role="option"
									aria-selected={version.value === requestedVersion}
									disabled={installState === 'working'}
									onclick={() => selectVersion(version.value)}
								>
									<span>{version.label ?? version.value}</span>
									<div class="version-row-badges">
										{#if version.isLatest}<span class="version-latest-marker">Latest</span>{/if}
										{#if version.isInstalled}<span class="version-installed-marker">Installed</span
											>{/if}
									</div>
								</button>
							</div>
						{/each}
					{/if}
				</div>
				<label class="install-version-toggle">
					<input
						type="checkbox"
						checked={showNonTaggedCommits}
						disabled={installState === 'working'}
						onchange={(event) =>
							toggleNonTaggedCommits((event.currentTarget as HTMLInputElement).checked)}
					/>
					<span>
						<strong>Show non-tagged commits</strong>
					</span>
				</label>
			</aside>

			<div
				class={[
					'install-dialog-column install-manifest-column',
					{
						'hpm-error-outline': unresolvedConfigIssueCount > 0,
						'has-unresolved-config-issues': unresolvedConfigIssueCount > 0
					}
				]}
			>
				{#if packageFiles.length > 0}
					<section
						class={[
							'install-package-chooser',
							{ 'hpm-controller-highlight': hoveredConfigController === 'package-file' }
						]}
						aria-labelledby="install-package-file-title"
					>
						<strong id="install-package-file-title">Package file</strong>
						<div class="install-package-chooser-row">
							<section
								class="install-manifest-mode-section"
								aria-labelledby="install-manifest-mode-title"
							>
								<div class="install-manifest-mode-switch">
									<div
										class="install-manifest-mode-options"
										role="radiogroup"
										aria-label="Manifest edit mode"
									>
										<label
											class={[
												'install-manifest-mode-option',
												{ 'is-selected': manifestEditMode === 'controls' }
											]}
										>
											<span
												class="install-manifest-control-rail install-manifest-control-rail-radio"
											>
												<input
													type="radio"
													name="install-manifest-edit-mode"
													value="controls"
													checked={manifestEditMode === 'controls'}
													disabled={installState === 'working'}
													onchange={() => setManifestEditMode('controls')}
												/>
												<span class="install-manifest-control-rail-mark" aria-hidden="true"></span>
											</span>
											<span>Control mode</span>
										</label>
										<label
											class={[
												'install-manifest-mode-option',
												{ 'is-selected': manifestEditMode === 'manual' }
											]}
										>
											<span
												class="install-manifest-control-rail install-manifest-control-rail-radio"
											>
												<input
													type="radio"
													name="install-manifest-edit-mode"
													value="manual"
													checked={manifestEditMode === 'manual'}
													disabled={installState === 'working'}
													onchange={() => setManifestEditMode('manual')}
												/>
												<span class="install-manifest-control-rail-mark" aria-hidden="true"></span>
											</span>
											<span>Manual edit</span>
										</label>
									</div>
								</div>
							</section>
							{#if mode === 'install'}
								<label class="install-manifest-select">
									<select
										aria-label="Houdini package manifest"
										value={draft.packageFile}
										disabled={installState === 'working'}
										onchange={(event) =>
											selectPackageFile((event.currentTarget as HTMLSelectElement).value)}
									>
										{#each packageFiles as packageFile (packageFile)}
											<option value={packageFile}>{packageFile}</option>
										{/each}
									</select>
								</label>
							{/if}
						</div>
					</section>
				{/if}
				{#if packageFiles.length > 0}
					{#if manifestEditMode === 'controls'}
						<ConfigFixesPanel
							bind:state={manifestFixState}
							disabled={installState === 'working'}
							fixesDisabled={installState === 'working'}
							idPrefix="install-manifest"
							layout="table"
							{manifestIssues}
							manifestFatal={selectedManifestPreflight?.fatal ?? false}
							manifestUninspected={!selectedManifestPreflight}
							{manifestDraftError}
							highlightedControllerId={hoveredConfigController}
						/>
					{/if}
				{:else}
					<p class="install-manifest-empty">No package manifest is available.</p>
				{/if}
				{#if packageFiles.length === 0}
					<p class="install-manifest-empty" role="alert">
						No JSON package files were found in this repository. Installation is unavailable.
					</p>
				{:else}
					{#if manifestEditMode === 'controls' && (mode === 'install' || incomingHasHpmMetadata)}
						<label
							class={[
								'install-hpm-metadata-section',
								{ 'hpm-controller-highlight': hoveredConfigController === 'hpm-metadata' }
							]}
							aria-labelledby="install-hpm-metadata-title"
							onpointerenter={() => (hoveredConfigController = 'hpm-metadata')}
							onpointerleave={() => (hoveredConfigController = null)}
						>
							<span class="install-manifest-control-rail">
								<input
									type="checkbox"
									aria-label="HPM Metadata"
									checked={includeHpmMetadata}
									disabled={installState === 'working'}
									onchange={(event) => {
										includeHpmMetadata = (event.currentTarget as HTMLInputElement).checked;
										hpmMetadataChanged = includeHpmMetadata !== initialIncludeHpmMetadata;
										if (!includeHpmMetadata) {
											manifestFixState.applyHpmMetadataRefresh = false;
										}
									}}
								/>
								<span class="install-manifest-control-rail-mark" aria-hidden="true"></span>
							</span>
							<div>
								<strong id="install-hpm-metadata-title">HPM Metadata</strong>
								<p>
									Adds repository and version details so HPM can identify and track this plugin.
								</p>
							</div>
						</label>
					{/if}
					{#if manifestEditMode === 'controls'}
						<PackageConfigControls
							config={effectiveManifestConfig ?? {}}
							disabled={installState === 'working'}
							onChange={updateManifestConfig}
							highlightedControllerId={hoveredConfigController}
							destinationChoice={draft.destinationChoice}
							customDestination={draft.customDestination}
							{remoteSourceOptions}
							{existingPluginPathOptions}
							{hpmPluginDestination}
							{hpmPluginFolderExists}
							hpmPluginParentPath={hpmPluginParentPath(hpmPluginDestination)}
							{hpmFolderActionState}
							{hpmFolderActionMessage}
							{customDestinationChanged}
							onDestinationChange={changeDestination}
							onCustomDestinationChange={(value) => {
								draft.customDestination = value;
								scheduleLivePathValidation(previewTextForDestination(value));
								scheduleDestinationPreflight(value, true);
							}}
							onActivateCustomDestination={activateCustomDestination}
							onResetCustomDestination={resetCustomDestination}
							onOpenHpmPluginFolder={openHpmPluginFolder}
							pathAlias={manifestFixState.legacyPathAlias}
							{livePathValidationState}
							onPathAliasChange={(alias) => {
								manifestFixState.legacyPathAlias = alias;
								if (manifestConfig && manifestConfig.path === undefined) {
									const nextConfig = { ...manifestConfig };
									const destination =
										draft.destinationChoice === 'custom'
											? draft.customDestination
											: requestedDestination;

									delete nextConfig.path;
									delete nextConfig.hpath;
									delete nextConfig.HOUDINI_PATH;
									if (Array.isArray(nextConfig.env)) {
										nextConfig.env = nextConfig.env.map((entry) => {
											if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
											const envEntry = { ...(entry as Record<string, unknown>) };
											delete envEntry.HOUDINI_PATH;
											return envEntry;
										});
									} else if (
										nextConfig.env &&
										typeof nextConfig.env === 'object' &&
										!Array.isArray(nextConfig.env)
									) {
										const envEntry = { ...(nextConfig.env as Record<string, unknown>) };
										delete envEntry.HOUDINI_PATH;
										nextConfig.env = envEntry;
									}

									if (alias === 'hpath') {
										nextConfig.hpath = destination;
									} else if (Array.isArray(nextConfig.env) && nextConfig.env.length) {
										const firstEntry = nextConfig.env[0];
										if (
											firstEntry &&
											typeof firstEntry === 'object' &&
											!Array.isArray(firstEntry)
										) {
											(firstEntry as Record<string, unknown>).HOUDINI_PATH = destination;
										} else {
											nextConfig.env = [{ HOUDINI_PATH: destination }];
										}
									} else if (
										nextConfig.env &&
										typeof nextConfig.env === 'object' &&
										!Array.isArray(nextConfig.env)
									) {
										(nextConfig.env as Record<string, unknown>).HOUDINI_PATH = destination;
									} else {
										nextConfig.env = [{ HOUDINI_PATH: destination }];
									}
									updateManifestConfig(nextConfig);
									scheduleLivePathValidation(JSON.stringify(nextConfig));
								}
							}}
						/>
					{/if}
				{/if}
			</div>

			<div
				class={[
					'install-dialog-column install-preview-column',
					{
						'has-generated-config-warning': generatedConfigWarnings.length > 0,
						'hpm-error-outline': generatedConfigWarnings.length > 0,
						'hpm-controller-highlight': hoveredConfigController === 'manifest-editor'
					}
				]}
			>
				{#if packageFiles.length > 0}
					<ConfigPreviewPanel
						originalText={draft.manifestTextInitial}
						previewText={installPreviewText}
						{evaluatedVariables}
						missingPaths={mode === 'edit' ? liveMissingPaths : []}
						missingPathValues={mode === 'edit' ? liveMissingPathValues : []}
						issueKinds={manifestIssues.map((issue) =>
							issue.code === 'path-alias-conflict'
								? 'duplicate-path-aliases'
								: issue.code === 'path-alias-location'
									? 'invalid-path-alias-location'
									: issue.code
						)}
						issueDescriptions={Object.fromEntries(
							manifestIssues.map((issue) => [
								issue.code === 'path-alias-conflict'
									? 'duplicate-path-aliases'
									: issue.code === 'path-alias-location'
										? 'invalid-path-alias-location'
										: issue.code,
								issue.message
							])
						)}
						highlightedControllerId={hoveredConfigController}
						editable={manifestEditMode === 'manual'}
						fillHeight
						resetAvailable={hpmMetadataChanged}
						lockedRanges={manifestEditMode === 'controls' ? destinationLockedRanges : []}
						locked={manifestEditMode === 'controls' &&
							(manifestFixState.applyPathAliasFix ||
								manifestFixState.applyPathAliasLocationFix ||
								manifestFixState.migrateLegacyPath)}
						onReset={resetManifestChanges}
						disabled={installState === 'working'}
						onLockedRangeHover={(range) => (hoveredConfigController = range?.controllerId ?? null)}
						onEdit={manifestEditMode === 'manual' ? updateManifestText : undefined}
					/>
				{:else}
					<p class="install-manifest-empty">No package manifest is available.</p>
				{/if}
			</div>

			<div class="install-dialog-column install-review-column">
				<fieldset
					class={[
						'install-dialog-fieldset',
						{
							'is-missing-install-target': selectedInstallCount === 0,
							'hpm-error-outline': selectedInstallCount === 0,
							'hpm-controller-highlight': hoveredConfigController === 'install-targets'
						}
					]}
				>
					<legend class="install-fieldset-heading">
						<span>Houdini installs</span>
						<span class="install-selection-actions">
							<button
								type="button"
								class="selection-link"
								disabled={installState === 'working' || mode === 'edit'}
								onclick={() => setAllInstallTargets(true)}>All</button
							>
							<button
								type="button"
								class="selection-link"
								disabled={installState === 'working' || mode === 'edit'}
								onclick={() => setAllInstallTargets(false)}>Clear</button
							>
						</span>
					</legend>
					<p class="install-selection-summary">
						{selectedInstallCount} of {installs.length} Houdini installs
					</p>
					<div class="install-target-options">
						{#each installs as install (install.id)}
							<label
								class={[
									'install-target-option',
									draft.selectedInstallIds.includes(install.id) ? 'is-selected' : ''
								]}
							>
								<span class="install-target-toggle">
									<input
										type="checkbox"
										checked={draft.selectedInstallIds.includes(install.id)}
										disabled={installState === 'working' || mode === 'edit'}
										onchange={(event) =>
											toggleInstallTarget(
												install.id,
												(event.currentTarget as HTMLInputElement).checked
											)}
									/>
									<span class="install-target-toggle-mark" aria-hidden="true"></span>
								</span>
								<span>
									<strong class="install-target-version">
										<img src={houdiniBadge} alt="" width={14} aria-hidden="true" />
										<span>Houdini {install.version}</span>
										<span class="build-badge" data-tooltip="Build">{install.build}</span>
									</strong>
									<span class="install-version-change">
										<span class="install-version-current">{currentVersionLabel(install.id)}</span>
										{#if draft.selectedInstallIds.includes(install.id)}
											<span class="install-version-arrow" aria-hidden="true">→</span>
											<span class="install-version-next">
												{requestedVersion
													? versionDisplayLabel(requestedVersion)
													: 'Choose a version'}
											</span>
											{#if isSameVersion(install.id)}
												<TriangleAlert
													size={18}
													strokeWidth={2}
													class="install-version-warning"
													aria-label="Selected version is already installed"
													data-tooltip="Selected version is already installed"
												/>
											{/if}
										{/if}
									</span>
								</span>
							</label>
						{/each}
					</div>
				</fieldset>

				<fieldset
					class={[
						'install-dialog-fieldset',
						{ 'hpm-controller-highlight': hoveredConfigController === 'after-install' }
					]}
				>
					<legend>After install</legend>
					<label class="install-open-folder-option">
						<input
							type="checkbox"
							bind:checked={draft.openInstalledFolder}
							disabled={installState === 'working'}
						/>
						<span>
							<strong>Open plugin folder</strong>
						</span>
					</label>
					<label class="install-open-folder-option">
						<input
							type="checkbox"
							bind:checked={draft.openInstalledConfig}
							disabled={installState === 'working'}
						/>
						<span>
							<strong>Open plugin config</strong>
						</span>
					</label>
				</fieldset>

				{#if plugin.provenanceSource === 'catalog' && plugin.pinnedCommit && plugin.manifestBlobSha}
					<div class="install-provenance curated-provenance" role="note">
						<div class="install-provenance-heading">
							<ShieldCheck size={17} strokeWidth={1.8} aria-hidden="true" />
							<strong>Curated provenance</strong>
						</div>
						<div class="install-provenance-grid">
							<div>
								<span>Selected ref</span>
								<code>{selectedVersion?.value ?? 'Choose a ref'}</code>
							</div>
							<div>
								<span
									><GitCommitHorizontal size={14} strokeWidth={1.8} aria-hidden="true" /> Approved commit</span
								>
								<code title={plugin.pinnedCommit}>{shortSha(plugin.pinnedCommit)}</code>
							</div>
							<div>
								<span
									><FileCheck2 size={14} strokeWidth={1.8} aria-hidden="true" /> Manifest file</span
								>
								<code>{plugin.packageFile ?? 'package manifest'}</code>
							</div>
							<div>
								<span>Approved blob SHA</span>
								<code title={plugin.manifestBlobSha}>{shortSha(plugin.manifestBlobSha)}</code>
							</div>
						</div>
						<p>
							The selected ref is checked against approved provenance. A tag that differs from the
							curated pin may still be installed, but it will be marked unverified.
						</p>
					</div>
				{:else if plugin.provenanceSource === 'github'}
					<div class="install-provenance repository-provenance" role="note">
						<div class="install-provenance-heading">
							<GitCommitHorizontal size={17} strokeWidth={1.8} aria-hidden="true" />
							<strong>Repository provenance</strong>
						</div>
						<p>
							The checked-out commit and manifest hash will be recorded after checkout. This
							repository is not pre-approved by the curated catalog.
						</p>
					</div>
				{/if}
				{#if message}
					<p class={['install-message', `is-${installState}`]} aria-live="polite">{message}</p>
				{/if}
				<fieldset
					class={[
						'install-dialog-fieldset',
						'install-config-issues',
						{
							'is-config-issue-highlighted':
								selectedInstallCount === 0 ||
								unresolvedConfigIssueCount > 0 ||
								generatedConfigWarnings.length > 0 ||
								manifestDraftError,
							'hpm-controller-highlight': hoveredConfigController === 'config-issues',
							'hpm-error-outline':
								selectedInstallCount === 0 ||
								unresolvedConfigIssueCount > 0 ||
								generatedConfigWarnings.length > 0 ||
								Boolean(manifestDraftError)
						}
					]}
					data-testid="config-issues-section"
				>
					<legend>Issue Summary</legend>
					<ul class="install-config-issues-list" data-testid="config-issues-list">
						{#if selectedInstallCount === 0}
							<li
								role="presentation"
								onpointerenter={() => (hoveredConfigController = 'install-targets')}
								onpointerleave={() => (hoveredConfigController = null)}
							>
								<span class="install-config-issue-mark" aria-hidden="true"></span>
								<span>No Houdini install target selected</span>
							</li>
						{/if}
						{#if manifestDraftError}
							<li
								role="presentation"
								onpointerenter={() => (hoveredConfigController = 'manifest-editor')}
								onpointerleave={() => (hoveredConfigController = null)}
							>
								<span class="install-config-issue-mark" aria-hidden="true"></span>
								<span>
									{#each badgeTextSegments(manifestDraftError) as segment, segmentIndex (`${segmentIndex}:${segment.text}`)}
										{#if segment.badge}<span class="install-text-badge">{segment.text}</span
											>{:else}{segment.text}{/if}
									{/each}
								</span>
							</li>
						{:else}
							{#each manifestIssues as issue, issueIndex (`${issue.code}:${issueIndex}`)}
								<li
									role="presentation"
									data-issue-id={autofixIdForIssueCode(issue.code)}
									onpointerenter={() =>
										(hoveredConfigController = manifestIssueController(issue.code))}
									onpointerleave={() => (hoveredConfigController = null)}
								>
									<span class="install-config-issue-mark" aria-hidden="true"></span>
									<span>
										{#each badgeTextSegments(issue.message) as segment, segmentIndex (`${segmentIndex}:${segment.text}`)}
											{#if segment.badge}<span class="install-text-badge">{segment.text}</span
												>{:else}{segment.text}{/if}
										{/each}
									</span>
								</li>
							{/each}
						{/if}
						{#if hpmMetadataIssueMessage && !manifestFixState.applyHpmMetadataRefresh}
							<li
								role="presentation"
								data-issue-id={targets.some(
									(target: ActivationTarget) =>
										target.pluginId === plugin.id && target.hpmMetadataInvalid
								)
									? 'invalid-hpm-metadata'
									: 'stale-hpm-metadata'}
								onpointerenter={() => (hoveredConfigController = 'hpm-metadata')}
								onpointerleave={() => (hoveredConfigController = null)}
							>
								<span class="install-config-issue-mark" aria-hidden="true"></span>
								<span>{hpmMetadataIssueMessage}</span>
							</li>
						{/if}
						{#each generatedConfigWarnings as warning (warning)}
							<li
								role="presentation"
								onpointerenter={() =>
									(hoveredConfigController = generatedWarningController(warning))}
								onpointerleave={() => (hoveredConfigController = null)}
							>
								{#if /missing path/i.test(warning) && livePathValidationState === 'validating'}
									<span
										class="install-config-issue-spinner"
										role="status"
										aria-label="Checking package paths"
										aria-live="polite"
									></span>
								{:else}
									<span class="install-config-issue-mark" aria-hidden="true"></span>
								{/if}
								<span>
									{#each badgeTextSegments(warning) as segment, segmentIndex (`${segmentIndex}:${segment.text}`)}
										{#if segment.badge}<span class="install-text-badge">{segment.text}</span
											>{:else}{segment.text}{/if}
									{/each}
								</span>
							</li>
						{/each}
						{#if selectedInstallCount > 0 && !manifestDraftError && manifestIssues.length === 0 && (!hpmMetadataIssueMessage || manifestFixState.applyHpmMetadataRefresh) && unresolvedConfigIssueCount === 0 && generatedConfigWarnings.length === 0}
							<li class="is-no-config-issues">
								<Check
									class="install-config-no-issues-check"
									size={14}
									strokeWidth={2}
									aria-hidden="true"
								/>
								<span>No config issues</span>
							</li>
						{/if}
					</ul>
				</fieldset>
				<fieldset
					class={[
						'install-dialog-fieldset',
						'install-current-changes',
						{ 'has-current-changes': currentChanges.length > 0 }
					]}
					data-testid="current-changes-section"
				>
					<legend>Current Changes</legend>
					{#if currentChanges.length}
						<ul class="install-current-changes-list" data-testid="current-changes-list">
							{#each currentChanges as change (change.controllerId)}
								<li
									role="presentation"
									onpointerenter={() => (hoveredConfigController = change.controllerId)}
									onpointerleave={() => (hoveredConfigController = null)}
								>
									<span
										class={['install-current-change-mark', `is-${change.kind}`]}
										aria-hidden="true"
									>
										{#if change.kind === 'added'}+{:else if change.kind === 'removed'}−{:else}<span
											></span>{/if}
									</span>
									<span>
										{#each badgeTextSegments(change.label) as segment, segmentIndex (`${segmentIndex}:${segment.text}`)}
											{#if segment.badge}<span class="install-text-badge">{segment.text}</span
												>{:else}{segment.text}{/if}
										{/each}
									</span>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="install-current-changes-empty">No changes</p>
					{/if}
				</fieldset>
			</div>
		</div>
	</dialog>
	{#if applyConfigPreviewOpen}
		<div class="apply-config-preview-backdrop">
			<button
				type="button"
				class="apply-config-preview-dismiss"
				aria-label="Close apply config preview"
				onclick={() => (applyConfigPreviewOpen = false)}
			></button>
			<dialog
				open
				class="apply-config-preview-dialog"
				aria-labelledby="apply-config-preview-title"
				aria-describedby="apply-config-preview-description"
			>
				<div class="apply-config-preview-header">
					<div>
						<h2 id="apply-config-preview-title">Review config changes</h2>
						<p id="apply-config-preview-description">
							Confirm the config after active checks finish.
						</p>
					</div>
					<button
						type="button"
						class="dialog-close-button"
						aria-label="Close apply config preview"
						onclick={() => (applyConfigPreviewOpen = false)}
					>
						×
					</button>
				</div>
				<div class="apply-config-preview-content">
					<pre>{installPreviewText || '(empty)'}</pre>
				</div>
				<div class="apply-config-preview-processes">
					<h3>Active processes</h3>
					<div
						class={[
							'apply-config-preview-process',
							{ 'is-warning': livePathValidationState === 'ready' && liveMissingPaths.length }
						]}
					>
						{#if livePathValidationState === 'validating'}
							<span class="apply-config-preview-spinner" aria-label="Path value validation running"
							></span>
						{:else if liveMissingPaths.length}
							<TriangleAlert
								size={18}
								strokeWidth={2}
								class="apply-config-preview-warning"
								aria-label="Path value validation warning"
							/>
						{:else}
							<Check
								size={18}
								strokeWidth={2}
								class="apply-config-preview-success"
								aria-label="Path value validation complete"
							/>
						{/if}
						<div>
							<strong>Path value validation</strong>
							<span>
								{#if livePathValidationState === 'validating'}
									Checking package paths...
								{:else if liveMissingPaths.length}
									{liveMissingPaths.length} missing path{liveMissingPaths.length === 1 ? '' : 's'} found
								{:else}
									All package paths exist
								{/if}
							</span>
						</div>
					</div>
					{#if mode === 'install'}
						<div
							class={[
								'apply-config-preview-process',
								{
									'is-warning':
										destinationPreflightStatus === 'error' ||
										destinationPreflight?.state === 'unknown'
								}
							]}
						>
							{#if destinationPreflightStatus === 'checking'}
								<span
									class="apply-config-preview-spinner"
									aria-label="Existing destination check running"
								></span>
							{:else if destinationPreflightStatus === 'error' || destinationPreflight?.state === 'unknown'}
								<TriangleAlert
									size={18}
									strokeWidth={2}
									class="apply-config-preview-warning"
									aria-label="Existing destination contents warning"
								/>
							{:else}
								<Check
									size={18}
									strokeWidth={2}
									class="apply-config-preview-success"
									aria-label="Existing destination contents check complete"
								/>
							{/if}
							<div>
								<strong>Existing plugin contents</strong>
								<span>
									{#if destinationPreflightStatus === 'checking'}
										Checking destination contents...
									{:else if destinationPreflightStatus === 'error'}
										{destinationPreflightError}
									{:else if destinationPreflight?.state === 'unknown'}
										Found {destinationPreflight.entries.length} existing item{destinationPreflight
											.entries.length === 1
											? ''
											: 's'}.
									{:else if destinationPreflight?.state === 'known-git'}
										Clean matching Git payload found
										{destinationPreflight.git?.commit
											? `at ${destinationPreflight.git.commit.slice(0, 12)}`
											: ''}; it can be adopted.
									{:else if destinationPreflight?.state === 'hpm-managed'}
										Only HPM-managed directories were found.
									{:else}
										Destination is empty.
									{/if}
								</span>
								{#if destinationPreflight?.state === 'unknown'}
									<span class="apply-config-preview-entry-list">
										{destinationPreflight.entries
											.slice(0, 6)
											.map((entry) => `${entry.name}${entry.kind === 'directory' ? '/' : ''}`)
											.join(', ')}
										{destinationPreflight.entries.length > 6
											? `, and ${destinationPreflight.entries.length - 6} more`
											: ''}
									</span>
									<label class="apply-config-preview-archive-choice">
										<input
											type="checkbox"
											aria-label="Move existing files and folders into archive"
											checked={archiveExistingContents}
											disabled={destinationPreflight.unsafeEntries.length > 0}
											onchange={(event) => (archiveExistingContents = event.currentTarget.checked)}
										/>
										<span>
											{#if destinationPreflight.unsafeEntries.length}
												Uncheck to cancel. Existing symbolic links or reparse points cannot be
												archived automatically.
											{:else}
												Move existing files and folders into
												<code
													>{destinationPreflight.archivePlan?.proposedPath ??
														'an archive folder'}</code
												>
											{/if}
										</span>
									</label>
								{/if}
							</div>
						</div>
					{/if}
					{#if configurePageHasIssues}
						<div class="apply-config-preview-process is-warning">
							<TriangleAlert
								size={18}
								strokeWidth={2}
								class="apply-config-preview-warning"
								aria-label="Configure page issues"
							/>
							<div>
								<strong>Configure page issues</strong>
								<span>Review the Issue Summary before continuing.</span>
							</div>
						</div>
					{:else}
						<div class="apply-config-preview-process">
							<Check
								size={18}
								strokeWidth={2}
								class="apply-config-preview-success"
								aria-label="Configure page checks complete"
							/>
							<div>
								<strong>Configure page issues</strong>
								<span>No unresolved issues found.</span>
							</div>
						</div>
					{/if}
				</div>
				<div class="apply-config-preview-actions">
					<button
						type="button"
						class="dialog-secondary-button"
						onclick={() => (applyConfigPreviewOpen = false)}
					>
						Go back
					</button>
					<button
						type="button"
						class={[
							'dialog-primary-button',
							{
								'apply-config-preview-warning-button':
									liveMissingPaths.length ||
									configurePageHasIssues ||
									destinationPreflightStatus === 'error' ||
									destinationPreflight?.state === 'unknown'
							}
						]}
						disabled={livePathValidationState === 'validating' ||
							destinationPreflightStatus === 'checking' ||
							destinationPreflightStatus === 'error' ||
							(destinationPreflight?.state === 'unknown' &&
								(!archiveExistingContents || destinationPreflight.unsafeEntries.length > 0)) ||
							!canInstall}
						onclick={confirmApplyConfig}
					>
						{destinationPreflight?.state === 'unknown'
							? archiveExistingContents
								? 'Move existing contents and install'
								: 'Enable moving existing contents'
							: liveMissingPaths.length || configurePageHasIssues
								? mode === 'edit'
									? 'Apply anyway'
									: 'Install anyway'
								: mode === 'edit'
									? 'Apply config'
									: 'Install plugin'}
					</button>
				</div>
			</dialog>
		</div>
	{/if}
</div>

<style>
	.apply-config-preview-backdrop {
		position: fixed;
		inset: 0;
		z-index: 9100;
		display: grid;
		place-items: center;
		padding: 24px;
		background: rgba(9, 14, 15, 0.78);
	}

	.apply-config-preview-dismiss {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border: 0;
		background: transparent;
		cursor: default;
	}

	.apply-config-preview-dialog {
		position: relative;
		z-index: 1;
		display: flex;
		width: min(720px, 100%);
		max-height: min(760px, calc(100dvh - 48px));
		flex-direction: column;
		gap: 16px;
		overflow: hidden;
		margin: 0;
		padding: 22px;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		background: #182224;
		box-shadow: 0 22px 70px rgba(0, 14, 15, 0.52);
	}

	.apply-config-preview-header,
	.apply-config-preview-actions {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
	}

	.apply-config-preview-header h2 {
		margin: 0;
		font-size: 20px;
	}

	.apply-config-preview-header p {
		margin: 6px 0 0;
		color: var(--text-muted);
		font-size: 12px;
	}

	.apply-config-preview-content {
		min-height: 180px;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: #101718;
	}

	.apply-config-preview-content pre {
		margin: 0;
		padding: 14px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-family: var(--font-mono);
		font-size: 12px;
		line-height: 1.6;
	}

	.apply-config-preview-processes {
		border-top: 1px solid var(--line);
		padding-top: 14px;
	}

	.apply-config-preview-processes h3 {
		margin: 0 0 10px;
		font-size: 12px;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}

	.apply-config-preview-process {
		display: grid;
		grid-template-columns: 24px 1fr;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		padding: 8px 10px;
		border: 1px solid transparent;
		border-radius: 6px;
	}

	.apply-config-preview-process.is-warning {
		border-color: rgba(224, 164, 88, 0.48);
		background: rgba(224, 164, 88, 0.08);
	}

	.apply-config-preview-process div {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.apply-config-preview-process span {
		color: var(--text-muted);
		font-size: 12px;
	}

	.apply-config-preview-entry-list {
		margin-top: 3px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.apply-config-preview-archive-choice {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin-top: 8px;
		cursor: pointer;
	}

	.apply-config-preview-archive-choice input {
		flex: 0 0 auto;
		margin-top: 1px;
	}

	.apply-config-preview-archive-choice span,
	.apply-config-preview-archive-choice code {
		color: var(--text);
		font-size: 12px;
		line-height: 1.4;
	}

	.apply-config-preview-spinner {
		width: 16px;
		height: 16px;
		border: 2px solid rgba(231, 214, 174, 0.25);
		border-top-color: #e7d6ae;
		border-radius: 50%;
		animation: apply-config-preview-spin 0.8s linear infinite;
	}

	.apply-config-preview-success {
		color: #70c49d;
	}

	.apply-config-preview-warning {
		color: #e0a458;
	}

	.apply-config-preview-process.is-warning strong,
	.apply-config-preview-process.is-warning span {
		color: #e0a458;
	}

	.apply-config-preview-actions {
		justify-content: flex-end;
	}

	.dialog-primary-button.apply-config-preview-warning-button {
		border-color: #e0a458;
		background: #b86f25;
		color: #fff7ea;
	}

	.dialog-primary-button.apply-config-preview-warning-button:hover:not(:disabled),
	.dialog-primary-button.apply-config-preview-warning-button:focus-visible:not(:disabled) {
		border-color: #f0bd76;
		background: #c98232;
	}

	@keyframes apply-config-preview-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.issues-dialog-backdrop {
		position: fixed;
		inset: 0;
		z-index: 9000;
		display: grid;
		place-items: center;
		padding: 24px;
		background: rgba(9, 14, 15, 0.72);
	}

	.install-page-shell {
		display: flex;
		min-height: 0;
		height: 100%;
		width: 100%;
	}

	.install-page-shell .install-page-dialog {
		position: static;
		width: 100%;
		height: 100%;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		box-shadow: none;
		overflow: visible;
	}

	.issues-dialog-dismiss {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border: 0;
		background: transparent;
		cursor: default;
	}

	.issues-dialog {
		position: relative;
		z-index: 1;
		display: flex;
		width: min(640px, 100%);
		height: min(820px, calc(100dvh - 48px));
		flex-direction: column;
		overflow: hidden;
		padding: 22px;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		background: #182224;
		box-shadow: 0 22px 70px rgba(0, 0, 0, 0.42);
	}

	.issues-dialog-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 20px;
	}

	.install-dialog-header-controls {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin-left: auto;
	}

	.issues-dialog-header h2 {
		margin: 0;
		font-size: 22px;
		font-weight: 600;
	}

	.install-dialog-title-row {
		display: flex;
		min-width: 0;
		align-items: center;
		gap: 9px;
	}

	.install-dialog-github-link {
		display: inline-flex;
		width: 30px;
		height: 30px;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		border: 1px solid var(--line);
		border-radius: 5px;
		color: var(--text-muted);
	}

	.install-dialog-github-link:hover,
	.install-dialog-github-link:focus-visible {
		border-color: #399b82;
		color: #b8ded2;
		outline: none;
	}

	.dialog-close-button {
		display: inline-flex;
		width: 34px;
		height: 34px;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}

	.dialog-close-button:hover,
	.dialog-close-button:focus-visible {
		border-color: #df6d58;
		color: #ffb09f;
		outline: none;
	}

	.install-dialog {
		width: 100%;
		height: 100%;
	}

	.install-dialog-layout {
		display: grid;
		grid-template-columns:
			minmax(180px, 0.3fr)
			minmax(360px, 1.2fr)
			minmax(300px, 0.9fr)
			minmax(280px, 0.75fr);
		min-height: 0;
		flex: 1 1 auto;
		gap: 8px;
		margin-top: 20px;
	}

	.version-panel {
		display: flex;
		min-height: 0;
		height: 100%;
		flex-direction: column;
		overflow: hidden;
		padding: 13px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.02);
	}

	.version-panel-heading {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 10px;
		padding: 2px 2px 10px;
		border-bottom: 1px solid var(--line);
	}

	.version-panel-heading > div {
		display: grid;
		min-width: 0;
		gap: 3px;
	}

	.install-dialog-kicker {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.version-panel-heading strong {
		min-width: 0;
		overflow-wrap: anywhere;
		font-size: 14px;
		font-weight: 650;
	}

	.version-release-date {
		color: var(--text-dim);
		font-size: 11px;
		line-height: 1.35;
	}

	.version-filter {
		display: grid;
		gap: 5px;
		margin-top: 10px;
		color: var(--text-dim);
		font-size: 11px;
	}

	.version-filter input {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		padding: 8px 9px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font: inherit;
		font-size: 12px;
	}

	.version-filter input:focus-visible {
		border-color: #399b82;
		outline: 2px solid rgba(57, 155, 130, 0.3);
		outline-offset: 1px;
	}

	.version-filter-empty {
		margin: 6px 4px;
		color: var(--text-muted);
		font-size: 12px;
	}

	.version-panel .version-select-menu {
		display: grid;
		min-height: 0;
		flex: 1 1 auto;
		align-content: start;
		grid-auto-rows: max-content;
		margin: 10px -4px 12px;
		padding: 4px;
		overflow-y: auto;
	}

	.version-panel .install-version-toggle {
		margin-top: auto;
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}

	.install-dialog-column {
		display: flex;
		min-height: 0;
		flex: 1 1 auto;
		flex-direction: column;
		gap: 14px;
		margin-top: 0;
		overflow-y: auto;
		padding-right: 2px;
	}

	.install-manifest-column,
	.install-preview-column,
	.install-review-column {
		min-width: 0;
	}

	.install-manifest-column {
		height: 100%;
		overflow-y: auto;
	}

	.install-manifest-column.has-unresolved-config-issues :global(.config-fix-table-shell) {
		border-color: #f08a24;
	}

	.install-preview-column {
		height: 100%;
		overflow: hidden;
	}

	.install-preview-column.has-generated-config-warning :global(.config-preview-panel) {
		outline: 1px solid #f08a24;
		outline-offset: -1px;
	}

	.install-manifest-column > .install-hpm-metadata-section {
		margin-top: 0;
	}

	.version-select-option {
		display: flex;
		align-items: center;
		gap: 7px;
	}

	.version-select-row {
		display: grid;
		grid-template-columns: 24px minmax(0, 1fr);
		align-items: center;
		gap: 2px;
	}

	.version-source-link {
		display: inline-flex;
		width: 24px;
		height: 24px;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}

	.version-source-link:hover,
	.version-source-link:focus-visible {
		background: rgba(255, 255, 255, 0.06);
		color: var(--text);
		outline: none;
	}

	.version-select-option {
		display: flex;
		width: 100%;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 4px 7px;
		border: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 12px;
		text-align: left;
		cursor: pointer;
		border-radius: 4px;
	}

	.version-latest-marker {
		padding: 2px 5px;
		border: 1px solid rgba(211, 155, 56, 0.4);
		border-radius: 3px;
		background: rgba(211, 155, 56, 0.1);
		color: #e2b95f;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 600;
		line-height: 1;
		text-transform: uppercase;
	}

	.version-installed-marker {
		padding: 2px 5px;
		border: 1px solid rgba(85, 196, 165, 0.42);
		border-radius: 3px;
		background: rgba(85, 196, 165, 0.12);
		color: #84d6bd;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 600;
		line-height: 1;
		text-transform: uppercase;
	}

	.version-panel-badges,
	.version-row-badges {
		display: flex;
		align-items: center;
		gap: 5px;
	}

	.version-select-option:hover,
	.version-select-option:focus-visible,
	.version-select-option.is-selected {
		background: rgba(57, 155, 130, 0.14);
		outline: none;
	}

	.install-version-toggle {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin-top: 8px;
		color: var(--text-muted);
		cursor: pointer;
	}

	.install-version-toggle input {
		accent-color: #399b82;
		flex: 0 0 auto;
		margin: 2px 0 0;
	}

	.install-version-toggle span {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.install-version-toggle strong {
		color: var(--text);
		font-size: 12px;
		font-weight: 600;
	}

	.install-dialog-fieldset {
		min-width: 0;
		margin: 0;
		padding: 0 12px 12px 12px;
		border: 1px solid var(--line);
		border-radius: 5px;
	}

	/* .install-config-issues {
		margin-top: auto;
	} */

	.install-config-issues-list {
		display: grid;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.install-config-issues-list li {
		display: flex;
		align-items: baseline;
		gap: 7px;
		padding: 3px 4px;
		border-radius: 4px;
	}

	.install-config-issues-list li:hover {
		background: var(--hpm-hover-bg-strong);
		color: #f8b35d;
	}

	.install-config-issues-list li.is-no-config-issues:hover {
		background: transparent;
		color: inherit;
	}

	.install-config-issue-mark {
		width: 5px;
		height: 5px;
		flex: 0 0 auto;
		border-radius: 50%;
		background: #f08a24;
	}

	.install-config-issue-spinner {
		width: 12px;
		height: 12px;
		flex: 0 0 12px;
		border: 2px solid rgba(231, 214, 174, 0.28);
		border-top-color: #f08a24;
		border-radius: 50%;
		animation: install-config-issue-spin 0.8s linear infinite;
	}

	@keyframes install-config-issue-spin {
		to {
			transform: rotate(360deg);
		}
	}

	:global(.install-config-no-issues-check) {
		flex: 0 0 auto;
		align-self: center;
		color: #55b79d;
	}

	.install-text-badge {
		display: inline;
		padding: 1px 5px;
		border: 1px solid rgba(211, 232, 225, 0.16);
		border-radius: 4px;
		background: rgba(211, 232, 225, 0.07);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
		line-height: 1.25;
		white-space: nowrap;
	}

	.install-config-issues.is-config-issue-highlighted .install-config-issues-list {
		color: #f08a24;
	}

	.install-config-issues.hpm-controller-highlight {
		border-color: #f08a24;
		background: rgba(240, 138, 36, 0.1);
	}

	.install-current-changes-list {
		display: grid;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.35;
	}

	.install-current-changes-list li {
		display: flex;
		align-items: baseline;
		gap: 7px;
		padding: 3px 4px;
		border-radius: 4px;
		cursor: default;
	}

	.install-current-changes-list li:hover,
	.install-current-changes-list li:focus-visible {
		background: var(--hpm-hover-bg-strong);
		color: #f8b35d;
	}

	.install-current-change-mark {
		display: inline-flex;
		width: 14px;
		height: 14px;
		flex: 0 0 auto;
		align-items: center;
		justify-content: center;
		border-radius: 50%;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 800;
		line-height: 1;
	}

	.install-current-change-mark.is-added {
		background: rgba(57, 155, 130, 0.18);
		color: #55b79d;
	}

	.install-current-change-mark.is-removed {
		background: rgba(223, 109, 88, 0.18);
		color: #ff9e8d;
	}

	.install-current-change-mark.is-changed {
		background: transparent;
	}

	.install-current-change-mark.is-changed > span {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: #f08a24;
	}

	.install-current-changes-empty {
		margin: 0;
		color: var(--text-dim);
		font-size: 12px;
	}

	.install-current-changes.has-current-changes {
		border-color: #55b79d;
	}

	.install-dialog-fieldset.is-missing-install-target {
		border-color: #f08a24;
	}

	.install-dialog-fieldset.is-config-issue-highlighted {
		border-color: #f08a24;
	}

	.install-dialog-fieldset legend {
		padding: 0 5px;
		color: var(--text);
		font-size: 12px;
		font-weight: 600;
	}

	.install-manifest-column {
		color: var(--text);
		font-size: 12px;
		line-height: 1.4;
	}

	.install-package-chooser {
		display: grid;
		gap: 7px;
		padding: 2px 0;
	}

	.install-package-chooser > strong {
		color: var(--text);
		font-size: 12px;
		font-weight: 600;
	}

	.install-package-chooser-row {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		justify-content: start;
		gap: 8px;
	}

	.install-manifest-column
		:is(.install-manifest-mode-option, .install-hpm-metadata-section, .install-destination-card) {
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.02);
	}

	.install-manifest-mode-section {
		display: grid;
		gap: 8px;
		min-width: 0;
	}

	.install-hpm-metadata-section strong {
		font-size: 12px;
		font-weight: 600;
	}

	.install-manifest-mode-switch {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 0;
	}

	.install-manifest-mode-options {
		display: inline-flex;
		flex-wrap: wrap;
		justify-content: flex-start;
		gap: 4px;
	}

	.install-manifest-mode-option {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 6px 9px;
		color: var(--text-muted);
		font-size: 12px;
		cursor: pointer;
	}

	.install-manifest-control-rail {
		position: relative;
		display: flex;
		align-self: stretch;
		width: 22px;
		min-height: 28px;
		flex: 0 0 22px;
		align-items: stretch;
	}

	.install-manifest-control-rail input {
		position: absolute;
		inset: 0;
		z-index: 1;
		width: 100%;
		height: 100%;
		margin: 0;
		cursor: pointer;
		opacity: 0;
	}

	.install-manifest-control-rail-mark {
		position: relative;
		display: block;
		width: 100%;
		min-height: 28px;
		box-sizing: border-box;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(8, 14, 16, 0.5);
		transition:
			background 140ms ease,
			border-color 140ms ease;
	}

	.install-manifest-control-rail-radio .install-manifest-control-rail-mark {
		align-self: center;
		width: 18px;
		height: 18px;
		min-height: 18px;
		border-radius: 50%;
	}

	.install-manifest-control-rail-mark::after {
		position: absolute;
		top: 50%;
		left: 50%;
		content: '';
		opacity: 0;
		transition: opacity 140ms ease;
	}

	.install-manifest-control-rail:not(.install-manifest-control-rail-radio)
		.install-manifest-control-rail-mark::after {
		width: 6px;
		height: 11px;
		border: solid #f2fff9;
		border-width: 0 2px 2px 0;
		transform: translate(-50%, -58%) rotate(45deg);
	}

	.install-manifest-control-rail-radio .install-manifest-control-rail-mark::after {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: #f2fff9;
		transform: translate(-50%, -50%);
	}

	.install-manifest-control-rail input:checked + .install-manifest-control-rail-mark {
		border-color: #3d9b7c;
		background: #2e8065;
	}

	.install-manifest-control-rail input:checked + .install-manifest-control-rail-mark::after {
		opacity: 1;
	}

	.install-manifest-control-rail input:focus-visible + .install-manifest-control-rail-mark {
		outline: 3px solid rgba(59, 155, 130, 0.26);
		outline-offset: 1px;
	}

	.install-manifest-control-rail input:disabled + .install-manifest-control-rail-mark {
		cursor: wait;
		opacity: 0.5;
	}

	.install-manifest-mode-option.is-selected {
		border-color: rgba(57, 155, 130, 0.55);
		background: rgba(57, 155, 130, 0.12);
		color: var(--text);
	}

	.install-manifest-mode-option:focus-within {
		outline: 2px solid rgba(57, 155, 130, 0.3);
		outline-offset: 1px;
	}

	.install-manifest-mode-option input {
		accent-color: #399b82;
		margin: 0;
	}

	.install-manifest-mode-error {
		margin: 0;
		color: #df6d58;
		line-height: 1.4;
	}

	.install-fieldset-heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.install-fieldset-heading > span:first-child {
		padding: 0;
	}

	.install-selection-actions {
		display: flex;
		flex: 0 0 auto;
		gap: 8px;
	}

	.selection-link {
		padding: 2px 0;
		border: 0;
		background: transparent;
		color: #55c4a5;
		cursor: pointer;
		font: inherit;
		font-size: 12px;
	}

	.selection-link:hover:not(:disabled),
	.selection-link:focus-visible:not(:disabled) {
		color: var(--text);
		outline: none;
		text-decoration: underline;
	}

	.selection-link:disabled {
		cursor: wait;
		opacity: 0.5;
	}

	.install-manifest-column :is(.install-hpm-metadata-section p) {
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		line-height: 1.4;
	}

	.install-hpm-metadata-section {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		margin-top: 8px;
		padding: 10px;
		cursor: pointer;
	}

	.install-hpm-metadata-section.hpm-controller-highlight {
		border-color: rgba(57, 155, 130, 0.55) !important;
		background: rgba(57, 155, 130, 0.12) !important;
	}

	.install-hpm-metadata-section > div {
		display: grid;
		min-width: 0;
		gap: 3px;
	}

	.install-hpm-metadata-section p {
		margin: 0;
	}

	.install-manifest-select {
		display: grid;
		gap: 6px;
		width: 100%;
		min-width: 0;
		color: var(--text-muted);
		font-size: 12px;
	}

	.install-manifest-select select,
	.install-destination-input {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		padding: 8px 9px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font: inherit;
		font-size: 12px;
	}

	.install-manifest-select select {
		width: 100%;
		min-width: 0;
		height: 40px;
		padding-top: 6px;
		padding-bottom: 6px;
	}

	.install-manifest-select select:focus-visible,
	.install-destination-input:focus-visible {
		border-color: #399b82;
		outline: 2px solid rgba(57, 155, 130, 0.3);
		outline-offset: 1px;
	}

	.install-manifest-empty {
		margin: 8px 0 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.4;
	}

	.install-target-options {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
		margin-top: 12px;
	}

	.install-target-option,
	.install-open-folder-option {
		display: flex;
		min-width: 0;
		align-items: flex-start;
		gap: 9px;
		padding: 9px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.02);
		cursor: pointer;
	}

	.install-target-option:hover,
	.install-open-folder-option:hover {
		border-color: var(--line-strong);
		background: rgba(255, 255, 255, 0.04);
	}

	.install-target-option.is-selected {
		border-color: rgba(57, 155, 130, 0.5);
		background: rgba(57, 155, 130, 0.08);
	}

	.install-target-option input,
	.install-open-folder-option input {
		accent-color: #399b82;
		flex: 0 0 auto;
		margin: 2px 0 0;
	}

	.install-target-toggle {
		position: relative;
		display: flex !important;
		align-self: stretch;
		width: 22px;
		min-height: 42px;
		flex: 0 0 22px;
		flex-direction: row !important;
		gap: 0 !important;
	}

	.install-target-toggle input {
		position: absolute;
		inset: 0;
		z-index: 1;
		width: 100%;
		height: 100%;
		margin: 0;
		cursor: pointer;
		opacity: 0;
	}

	.install-target-toggle-mark {
		position: relative;
		display: block !important;
		width: 100%;
		height: 100%;
		min-height: 42px;
		box-sizing: border-box;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(8, 14, 16, 0.5);
		transition:
			background 140ms ease,
			border-color 140ms ease;
	}

	.install-target-toggle-mark::after {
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
		transition: opacity 140ms ease;
	}

	.install-target-toggle input:checked + .install-target-toggle-mark {
		border-color: #3d9b7c;
		background: #2e8065;
	}

	.install-target-toggle input:checked + .install-target-toggle-mark::after {
		opacity: 1;
	}

	.install-target-toggle input:focus-visible + .install-target-toggle-mark {
		outline: 3px solid rgba(59, 155, 130, 0.26);
		outline-offset: 1px;
	}

	.install-target-toggle input:disabled + .install-target-toggle-mark {
		cursor: wait;
		opacity: 0.5;
	}

	.install-target-option span,
	.install-open-folder-option span {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 3px;
	}

	.install-target-option strong,
	.install-open-folder-option strong {
		font-size: 12px;
		font-weight: 600;
	}

	.install-target-version {
		display: flex !important;
		align-items: center;
		gap: 7px;
	}

	.install-target-version :global(svg) {
		flex: 0 0 auto;
		color: #84c9ae;
	}

	.install-target-version > span {
		display: inline !important;
		flex: 0 0 auto;
		flex-direction: initial !important;
	}

	.build-badge {
		padding: 2px 6px;
		border: 1px solid rgba(211, 155, 56, 0.4);
		border-radius: 4px;
		background: rgba(211, 155, 56, 0.1);
		color: #e2b95f;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
		font-weight: 600;
		line-height: 1.2;
	}

	.install-version-change {
		display: flex !important;
		align-items: center;
		flex-direction: row !important;
		flex-wrap: wrap;
		gap: 5px !important;
		margin-top: 2px;
	}

	.install-version-current,
	.install-version-next {
		display: block !important;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		line-height: 1.4;
	}

	.install-version-current {
		color: var(--text-muted);
	}

	.install-version-arrow {
		display: block !important;
		color: #e4b75c;
		font-size: 14px;
		font-weight: 600;
		line-height: 1;
	}

	.install-version-next {
		color: #55c4a5;
	}

	:global(.install-version-warning) {
		flex: 0 0 auto;
		color: #f08a24;
	}

	.install-destination-card {
		display: flex;
		min-width: 0;
		align-items: flex-start;
		gap: 9px;
		margin-top: 6px;
		padding: 8px;
		cursor: pointer;
	}

	.install-destination-card:hover {
		border-color: var(--line-strong);
		background: rgba(255, 255, 255, 0.04);
	}

	.install-destination-open-hpm {
		display: inline-flex;
		flex: 0 0 auto;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}

	.install-destination-open-hpm:hover,
	.install-destination-open-hpm:focus-visible {
		border-color: rgba(57, 155, 130, 0.55);
		background: rgba(57, 155, 130, 0.1);
		color: var(--text);
		outline: none;
	}

	.install-destination-open-hpm:disabled {
		cursor: wait;
		opacity: 0.5;
	}

	.install-hpm-folder-message {
		margin: 3px 0 0;
		color: var(--text-muted);
		font-size: 11px;
		overflow-wrap: anywhere;
	}

	.install-hpm-folder-message.is-error {
		color: #f08a24;
	}

	.install-destination-radio {
		accent-color: #399b82;
	}

	.install-destination-content {
		display: grid;
		min-width: 0;
		flex: 1 1 0;
		gap: 3px;
	}

	.install-destination-custom-control {
		display: flex;
		min-width: 0;
		gap: 6px;
		margin-top: 8px;
	}

	.install-destination-input {
		width: 0;
		flex: 1 1 0;
		margin: 0;
		font-family: 'Cascadia Code', 'Courier New', monospace;
	}

	.install-destination-reset {
		display: inline-flex;
		align-items: center;
		align-self: stretch;
		justify-content: center;
		width: 26px;
		flex: 0 0 auto;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}

	.install-destination-reset:hover,
	.install-destination-reset:focus-visible {
		border-color: rgba(57, 155, 130, 0.55);
		background: rgba(57, 155, 130, 0.1);
		color: var(--text);
		outline: none;
	}

	.install-destination-reset:disabled {
		cursor: wait;
		opacity: 0.5;
	}

	.install-destination-input:read-only {
		cursor: pointer;
		background: rgba(8, 14, 16, 0.38);
		color: var(--text-muted);
		opacity: 0.62;
	}

	.install-destination-input:disabled {
		cursor: wait;
		opacity: 0.5;
	}

	.install-review {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 8px;
		padding: 11px 12px;
		border: 1px solid rgba(57, 155, 130, 0.32);
		border-radius: 5px;
		background: rgba(57, 155, 130, 0.06);
	}

	.install-provenance {
		display: grid;
		gap: 9px;
		padding: 11px 12px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.025);
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.curated-provenance {
		border-color: rgba(57, 155, 130, 0.32);
		background: rgba(57, 155, 130, 0.06);
	}

	.install-provenance-heading,
	.install-provenance-grid span {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.install-provenance-heading {
		color: var(--text);
	}

	.install-provenance-heading :global(svg) {
		color: #55c4a5;
	}

	.install-provenance-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px 14px;
	}

	.install-provenance-grid > div {
		display: grid;
		gap: 3px;
		min-width: 0;
	}

	.install-provenance-grid span {
		color: var(--text-dim);
		font-size: 11px;
		text-transform: uppercase;
	}

	.install-provenance p {
		margin: 0;
	}

	.install-provenance code {
		max-width: 100%;
		overflow-wrap: anywhere;
	}

	.install-message {
		margin: 0;
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		line-height: 1.45;
	}

	.install-message.is-success {
		color: #399b82;
	}

	.install-message.is-error {
		color: #df6d58;
	}

	.install-dialog-actions {
		display: flex;
		align-items: flex-start;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 0;
	}

	.install-dialog-primary-action {
		position: relative;
		display: flex;
		align-items: center;
		gap: 8px;
		justify-items: end;
	}

	.install-blocked-action-hover {
		position: absolute;
		z-index: 3;
		inset: 0;
		width: 100%;
		height: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: not-allowed;
	}

	.apply-config-button-spinner {
		width: 14px;
		height: 14px;
		flex: 0 0 14px;
		border: 2px solid rgba(231, 214, 174, 0.25);
		border-top-color: #e7d6ae;
		border-radius: 50%;
		animation: apply-config-button-spin 0.8s linear infinite;
	}

	.dialog-primary-button.apply-config-warning-button {
		border-color: #e0a458;
		background: #b86f25;
		color: #fff7ea;
	}

	.dialog-primary-button.apply-config-warning-button:hover:not(:disabled),
	.dialog-primary-button.apply-config-warning-button:focus-visible:not(:disabled) {
		border-color: #f0bd76;
		background: #c98232;
	}

	@keyframes apply-config-button-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.dialog-secondary-button,
	.dialog-primary-button {
		min-height: 34px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 5px;
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}

	.dialog-secondary-button {
		background: transparent;
		color: var(--text-muted);
	}

	.dialog-primary-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		border-color: rgba(57, 155, 130, 0.5);
		background: #2e8065;
		color: #f2fff9;
	}

	.dialog-secondary-button:hover,
	.dialog-secondary-button:focus-visible,
	.dialog-primary-button:hover:not(:disabled),
	.dialog-primary-button:focus-visible:not(:disabled) {
		border-color: #e7d6ae;
		outline: none;
	}

	.dialog-primary-button:hover:not(:disabled),
	.dialog-primary-button:focus-visible:not(:disabled) {
		background: #399b82;
	}

	.dialog-primary-button:disabled {
		cursor: default;
		opacity: 0.55;
	}

	.install-dialog-actions .dialog-secondary-button {
		border-color: rgba(223, 109, 88, 0.5);
		color: #df6d58;
	}

	@media (max-width: 760px) {
		.install-dialog-backdrop {
			padding: 12px;
		}

		.install-dialog {
			height: calc(100dvh - 24px);
			max-height: calc(100dvh - 24px);
			padding: 16px;
		}

		.install-dialog-header-controls {
			width: 100%;
			margin-left: 0;
		}

		.install-dialog-header-controls .install-dialog-actions {
			flex: 1 1 auto;
		}

		.install-dialog-layout {
			grid-template-columns: minmax(0, 1fr);
			gap: 14px;
		}

		.version-panel {
			max-height: 300px;
		}

		.install-dialog-column {
			margin-top: 0;
		}

		.install-target-options {
			grid-template-columns: minmax(0, 1fr);
		}

		.install-fieldset-heading {
			align-items: flex-start;
			flex-direction: column;
		}

		.install-dialog-actions {
			align-items: stretch;
			flex-direction: row;
		}

		.install-provenance-grid {
			grid-template-columns: minmax(0, 1fr);
		}

		.install-dialog-actions button {
			flex: 1 1 0;
			min-width: 0;
		}

		.install-dialog-primary-action {
			flex: 1 1 0;
			min-width: 0;
		}

		.install-dialog-primary-action .dialog-primary-button {
			width: 100%;
		}

		.install-package-chooser-row {
			grid-template-columns: minmax(0, 1fr);
		}

		.install-manifest-select,
		.install-manifest-select select {
			width: 100%;
		}

		.install-manifest-mode-options {
			width: 100%;
		}
	}
</style>
