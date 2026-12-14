<script lang="ts">
	import { onMount } from 'svelte';
	import { FolderOpen, Plus } from '@lucide/svelte';
	import {
		fetchHoudiniDiscovery,
		fetchHoudiniDiscoverySnapshot,
		runHoudiniPluginAction
	} from '#lib/houdini/client.ts';
	import { packageConfigIssues } from '#lib/houdini/known-issues.ts';
	import { applyPackageConfigFixes } from '#lib/houdini/package-config-fixes.ts';
	import {
		houdiniPackageExpressionKeywords,
		houdiniPackageExpressionOperators,
		type HoudiniPackageExpressionKeyword,
		type HoudiniPackageExpressionOperator
	} from '#lib/houdini/package-config-schema.ts';
	import type { HoudiniDiscoveryResponse } from '#lib/houdini/types.ts';
	import ConfigFixesPanel from '#lib/live-json-editor/ConfigFixesPanel.svelte';
	import PackageConfigControls from '#lib/live-json-editor/PackageConfigControls.svelte';
	import ConfigPreviewPanel from '#lib/live-json-editor/ConfigPreviewPanel.svelte';
	import {
		configFixPlan,
		configHpath,
		correctedConfigText,
		createConfigFixState,
		effectiveHpath,
		type ConfigFixState
	} from '#lib/live-json-editor/config-editor.ts';
	import type { ConfigControllerId } from '#lib/live-json-editor/highlight-controller.ts';

	type EditorState = 'loading' | 'ready' | 'saving' | 'saved' | 'error';
	type ConfigEditMode = 'controls' | 'manual';
	type CompatibilityKeyword = HoudiniPackageExpressionKeyword | 'environment';
	type DeveloperEditor = ConfigFixState & {
		packagePath: string;
		state: EditorState;
		message: string;
	};

	let discovery = $state<HoudiniDiscoveryResponse | null>(null);
	let selectedInstallId = $state('');
	let packageFile = $state('');
	let sourcePath = $state('');
	let editMode = $state<ConfigEditMode>('controls');
	let manualConfigText = $state('');
	let manualConfigOriginalText = $state('');
	let manualModeError = $state('');
	let existingConfigFound = $state(false);
	let hoveredConfigController = $state<ConfigControllerId | null>(null);
	let folderActionMessage = $state('');
	let folderActionError = $state('');
	let compatibilityKeyword = $state<CompatibilityKeyword>('houdini_version');
	let compatibilityOperator = $state<HoudiniPackageExpressionOperator>('==');
	let compatibilityValue = $state('');
	let compatibilityEnvironmentName = $state('');
	let compatibilityTarget = $state<'enable' | 'load_package_once'>('enable');
	let compatibilityScope = $state<'all' | 'selected' | 'custom'>('all');
	let compatibilitySelectedVersions = $state<string[]>([]);
	let missingPaths = $state<string[]>([]);
	let missingPathValues = $state<string[]>([]);
	let pathValidationMessage = $state('');
	let loadingState = $state<'loading' | 'ready' | 'error'>('loading');
	let loadingError = $state('');
	let editor = $state<DeveloperEditor>({
		packagePath: '',
		...createConfigFixState({}, { defaultHpath: '' }),
		state: 'ready',
		message: ''
	});

	let selectedInstall = $derived(
		discovery?.installs.find((install) => install.id === selectedInstallId) ?? null
	);
	let developerPackageDirectory = $derived(
		selectedInstall?.packageRoots.find((root) => root.origin === 'user')?.path ??
			selectedInstall?.packageDirectory ??
			''
	);
	let targetConfigPreview = $derived(
		sourcePath.trim()
			? correctedConfigText(editor, sourcePath, undefined, true)
			: correctedConfigText(editor)
	);
	let manualConfigError = $derived.by(() => {
		if (!manualConfigText.trim()) return 'Manual JSON cannot be empty.';
		try {
			const parsed = JSON.parse(manualConfigText) as unknown;
			if (!isConfigObject(parsed)) return 'Manual JSON root must be an object.';
		} catch {
			return 'Manual JSON is not valid JSON.';
		}
		return '';
	});
	let configIssueDescriptions = $derived(
		Object.fromEntries(
			packageConfigIssues({
				usesLegacyPath: editor.config.path !== undefined,
				pathAliasConflict: editor.pathAliasConflict,
				pathAliasLocationIssue: editor.pathAliasLocationIssue,
				undefinedVariableReferences: editor.undefinedVariableReferences
			}).map((issue) => [issue.kind, issue.message])
		)
	);
	let canSave = $derived(
		loadingState === 'ready' &&
			Boolean(selectedInstallId) &&
			Boolean(normalizePackageFile(packageFile)) &&
			editor.state !== 'loading' &&
			editor.state !== 'saving' &&
			(editMode === 'manual' ? !manualConfigError : Boolean(sourcePath.trim()))
	);
	let compatibilityExpression = $derived.by(() => {
		const value = compatibilityValue.trim();
		if (!value) return '';
		if (compatibilityKeyword === 'environment') {
			const environmentName = compatibilityEnvironmentName.trim();
			if (!environmentName) return '';
			return `$${environmentName} ${compatibilityOperator} '${value.replace(/'/g, "''")}'`;
		}
		return `${compatibilityKeyword} ${compatibilityOperator} '${value.replace(/'/g, "''")}'`;
	});
	let compatibilityInstallOptions = $derived.by(() => {
		const options = new Map<string, { version: string; label: string }>();
		for (const install of discovery?.installs ?? []) {
			if (!options.has(install.version)) {
				options.set(install.version, { version: install.version, label: install.label });
			}
		}
		return [...options.values()].sort((left, right) => left.version.localeCompare(right.version));
	});
	let compatibilitySelectedExpression = $derived.by(() =>
		compatibilitySelectedVersions.map((version) => `houdini_version == '${version}'`).join(' or ')
	);

	onMount(() => {
		void loadDiscovery();
	});

	async function loadDiscovery(): Promise<void> {
		loadingState = 'loading';
		loadingError = '';
		try {
			const snapshot = await fetchHoudiniDiscoverySnapshot();
			const response = snapshot ?? (await fetchHoudiniDiscovery());
			discovery = response;
			if (!selectedInstallId && response.installs[0]) {
				selectedInstallId = response.installs[0].id;
			}
			loadingState = 'ready';
		} catch (error) {
			loadingState = 'error';
			loadingError = error instanceof Error ? error.message : String(error);
		}
	}

	function normalizePackageFile(value: string): string {
		const trimmed = value.trim();
		if (!trimmed) return '';
		return trimmed.toLowerCase().endsWith('.json') ? trimmed : `${trimmed}.json`;
	}

	function updateSourcePath(value: string): void {
		sourcePath = value;
		editor.hpath = value;
		editor.defaultHpath = value;
	}

	function applyCompatibilityPreset(
		preset: 'all' | 'major' | 'exact' | 'windows' | 'linux' | 'macos'
	): void {
		let expression: boolean | string = true;
		if (preset === 'all') {
			expression = true;
			const nextConfig = { ...editor.config };
			delete nextConfig[compatibilityTarget];
			updateEditorConfig(nextConfig);
			compatibilityScope = 'all';
			editor.message =
				compatibilityTarget === 'enable'
					? 'Removed the enable override. The package loads in every Houdini version.'
					: 'Removed the load_package_once override. The package uses Houdini’s default load behavior.';
			editor.state = 'ready';
			return;
		}
		if (preset === 'major' && selectedInstall) {
			const major = Number.parseInt(selectedInstall.version, 10);
			if (Number.isFinite(major)) {
				expression = `houdini_version >= '${selectedInstall.version}' and houdini_version < '${major + 1}.0'`;
			}
		} else if (preset === 'exact' && selectedInstall) {
			expression = `houdini_version == '${selectedInstall.version}.${selectedInstall.build}'`;
		} else if (preset === 'windows' || preset === 'linux' || preset === 'macos') {
			expression = `houdini_os == '${preset}'`;
		}

		const nextConfig = { ...editor.config };
		nextConfig[compatibilityTarget] = expression;
		updateEditorConfig(nextConfig);
		compatibilityScope = 'custom';
		editor.message =
			compatibilityTarget === 'enable'
				? 'Updated the package enable expression.'
				: 'Updated the load-package-once expression.';
		editor.state = 'ready';
	}

	function setCompatibilityScope(scope: 'all' | 'selected' | 'custom'): void {
		compatibilityScope = scope;
		if (scope === 'all') {
			applyCompatibilityPreset('all');
			return;
		}
		if (scope === 'selected' && compatibilitySelectedVersions.length === 0 && selectedInstall) {
			compatibilitySelectedVersions = [selectedInstall.version];
			applySelectedCompatibilityVersions();
		}
	}

	function toggleCompatibilityVersion(version: string, checked: boolean): void {
		compatibilitySelectedVersions = checked
			? [...new Set([...compatibilitySelectedVersions, version])]
			: compatibilitySelectedVersions.filter((candidate) => candidate !== version);
	}

	function applySelectedCompatibilityVersions(): void {
		if (!compatibilitySelectedExpression) return;
		const nextConfig = {
			...editor.config,
			[compatibilityTarget]: compatibilitySelectedExpression
		};
		updateEditorConfig(nextConfig);
		editor.message =
			compatibilityTarget === 'enable'
				? 'Applied the selected Houdini version expression.'
				: 'Applied the selected Houdini version expression to load-package-once.';
		editor.state = 'ready';
	}

	function applyCompatibilityExpression(): void {
		if (!compatibilityExpression) return;
		const nextConfig = { ...editor.config, [compatibilityTarget]: compatibilityExpression };
		updateEditorConfig(nextConfig);
		compatibilityScope = 'custom';
		editor.message =
			compatibilityTarget === 'enable'
				? 'Applied the package enable expression.'
				: 'Applied the load-package-once expression.';
		editor.state = 'ready';
	}

	function resetManualState(text: string): void {
		editMode = 'controls';
		manualConfigText = text;
		manualConfigOriginalText = text;
		manualModeError = '';
	}

	function resetChanges(): void {
		missingPaths = [];
		missingPathValues = [];
		pathValidationMessage = '';
		const configState = createConfigFixState(editor.config, {
			defaultHpath: sourcePath,
			pathAliasConflict: editor.pathAliasConflict,
			pathAliasLocationIssue: editor.pathAliasLocationIssue,
			undefinedVariableReferences: editor.undefinedVariableReferences,
			migrateLegacyPath: editor.config.path !== undefined
		});
		editor = { ...editor, ...configState, message: '' };
		resetManualState(correctedConfigText(editor));
	}

	function createDraft(): void {
		if (!selectedInstallId) return;
		if (!packageFile.trim()) packageFile = 'MyPlugin.json';
		folderActionMessage = '';
		folderActionError = '';
		missingPaths = [];
		missingPathValues = [];
		pathValidationMessage = '';
		const config: Record<string, unknown> = { enable: true };
		if (sourcePath.trim()) config.hpath = sourcePath.trim();
		editor = {
			packagePath: '',
			...createConfigFixState(config, {
				defaultHpath: sourcePath,
				migrateLegacyPath: false
			}),
			state: 'ready',
			message: 'Created an unsaved developer config draft.'
		};
		existingConfigFound = false;
		resetManualState(correctedConfigText(editor));
	}

	async function openDeveloperPackageFolder(): Promise<void> {
		if (!selectedInstallId || !developerPackageDirectory) return;
		folderActionMessage = '';
		folderActionError = '';
		try {
			const result = await runHoudiniPluginAction({
				action: 'open-path',
				installId: selectedInstallId,
				path: developerPackageDirectory
			});
			folderActionMessage = result.message;
		} catch (error) {
			folderActionError = getErrorMessage(error);
		}
	}

	async function loadConfig(): Promise<void> {
		const manifest = normalizePackageFile(packageFile);
		if (!selectedInstallId || !manifest || editor.state === 'saving') return;
		packageFile = manifest;
		missingPaths = [];
		missingPathValues = [];
		pathValidationMessage = '';
		editor.state = 'loading';
		editor.message = '';
		try {
			const result = await runHoudiniPluginAction({
				action: 'get-developer-config',
				installId: selectedInstallId,
				packageFile: manifest
			});
			const config = result.config ?? {};
			const configState = createConfigFixState(config, {
				defaultHpath: sourcePath,
				migrateLegacyPath: config.path !== undefined
			});
			const hpath = configHpath(config, sourcePath, configState.pathAlias);
			if (hpath.trim()) sourcePath = hpath;
			editor = {
				packagePath: result.packagePath ?? '',
				...configState,
				hpath: hpath.trim() ? hpath : sourcePath,
				state: 'ready',
				message: result.message
			};
			existingConfigFound = !result.message.startsWith('No existing developer package config');
			resetManualState(correctedConfigText(editor));
		} catch (error) {
			editor.state = 'error';
			editor.message = getErrorMessage(error);
		}
	}

	function updateEditorConfig(config: Record<string, unknown>): void {
		editor.config = { ...config };
	}

	function selectPathAlias(pathAlias: ConfigFixState['pathAlias']): void {
		editor.pathAlias = pathAlias;
	}

	function setEditMode(nextMode: ConfigEditMode): void {
		if (nextMode === 'manual') {
			editMode = 'manual';
			manualConfigText = targetConfigPreview;
			manualConfigOriginalText = targetConfigPreview;
			manualModeError = '';
			return;
		}

		const parsed = parseManualConfig(manualConfigText);
		if (!parsed) {
			manualModeError = 'Control mode requires valid JSON with an object root.';
			return;
		}
		const configState = createConfigFixState(parsed, {
			defaultHpath: sourcePath,
			migrateLegacyPath: false
		});
		editor = { ...editor, ...configState };
		resetManualState(correctedConfigText(editor));
	}

	function updateManualConfigText(text: string): void {
		manualConfigText = text;
		manualModeError = '';
	}

	function parseManualConfig(text: string): Record<string, unknown> | null {
		if (!text.trim()) return null;
		try {
			const parsed = JSON.parse(text) as unknown;
			return isConfigObject(parsed) ? parsed : null;
		} catch {
			return null;
		}
	}

	function isConfigObject(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	async function saveConfig(): Promise<void> {
		const manifest = normalizePackageFile(packageFile);
		if (
			!selectedInstallId ||
			!manifest ||
			editor.state === 'saving' ||
			(editMode === 'controls' && !effectiveHpath(editor).trim()) ||
			(editMode === 'manual' && Boolean(manualConfigError))
		) {
			return;
		}
		packageFile = manifest;
		editor.state = 'saving';
		editor.message = '';
		const configText =
			editMode === 'manual'
				? manualConfigText
				: JSON.stringify(
						applyPackageConfigFixes(editor.config, configFixPlan(editor, sourcePath, true)),
						null,
						2
					);
		try {
			const validation = await runHoudiniPluginAction({
				action: 'validate-config-paths',
				installId: selectedInstallId,
				configText
			});
			missingPaths = validation.missingPaths ?? [];
			missingPathValues = validation.missingPathValues ?? [];
			pathValidationMessage =
				missingPaths.length > 0 ? `${validation.message} The manifest can still be saved.` : '';
			const result = await runHoudiniPluginAction({
				action: 'update-developer-config',
				installId: selectedInstallId,
				packageFile: manifest,
				configText
			});
			editor.state = 'saved';
			editor.message = result.message;
			existingConfigFound = true;
			editor.packagePath = result.packagePath ?? '';
			const savedConfig =
				editMode === 'manual'
					? parseManualConfig(configText)
					: applyPackageConfigFixes(editor.config, configFixPlan(editor, sourcePath, true));
			if (savedConfig) {
				editor.config = savedConfig;
				resetManualState(JSON.stringify(savedConfig, null, 2));
			}
		} catch (error) {
			editor.state = 'error';
			editor.message = getErrorMessage(error);
		}
	}

	function getErrorMessage(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}
</script>

<div class="developer-page">
	<header class="developer-heading">
		<div>
			<p class="developer-eyebrow">Plugin development</p>
			<h1>Developer config</h1>
			<p>
				Set up a local plugin package manifest for a Houdini install.
				<a
					class="developer-docs-link"
					href="https://www.sidefx.com/docs/houdini/ref/plugins.html"
					target="_blank"
					rel="noopener noreferrer"
				>
					Houdini package syntax
				</a>
			</p>
		</div>
		<button type="button" class="developer-primary-button" onclick={createDraft}>
			<Plus size={15} strokeWidth={2} aria-hidden="true" />
			Create draft
		</button>
	</header>

	{#if loadingState === 'loading'}
		<p class="developer-status" aria-live="polite">Loading Houdini installs...</p>
	{:else if loadingState === 'error'}
		<p class="developer-status is-error" role="alert">{loadingError}</p>
	{:else}
		<section class="developer-target" aria-label="Developer package target">
			<div class="developer-target-section">
				<p class="developer-section-label">1. Target</p>
				<label>
					<span>Houdini install</span>
					<select
						aria-label="Houdini install"
						bind:value={selectedInstallId}
						disabled={editor.state === 'saving'}
					>
						{#each discovery?.installs ?? [] as install (install.id)}
							<option value={install.id}>{install.label}</option>
						{/each}
					</select>
				</label>
				<p class="developer-directory">
					{developerPackageDirectory || 'No user package directory found'}
				</p>
				<button
					type="button"
					class="developer-text-button"
					disabled={!developerPackageDirectory || editor.state === 'saving'}
					onclick={openDeveloperPackageFolder}
				>
					<FolderOpen size={14} strokeWidth={1.8} aria-hidden="true" />
					Open package folder
				</button>
			</div>

			<div class="developer-target-section">
				<p class="developer-section-label">2. Manifest</p>
				<label>
					<span>Package manifest filename</span>
					<input
						type="text"
						aria-label="Package manifest filename"
						bind:value={packageFile}
						placeholder="MyPlugin.json"
						disabled={editor.state === 'saving'}
					/>
				</label>
				<button
					type="button"
					class="developer-secondary-button"
					disabled={editor.state === 'loading' ||
						editor.state === 'saving' ||
						!normalizePackageFile(packageFile)}
					onclick={loadConfig}
				>
					Load existing
				</button>
			</div>

			<div class="developer-target-section">
				<p class="developer-section-label">3. Local source</p>
				<label>
					<span>Plugin source path</span>
					<input
						type="text"
						aria-label="Local plugin source"
						value={sourcePath}
						oninput={(event) => updateSourcePath((event.currentTarget as HTMLInputElement).value)}
						placeholder="C:\Plugins\MyPlugin"
						disabled={editor.state === 'loading' || editor.state === 'saving'}
					/>
				</label>
				<label>
					<span>Path key</span>
					<select
						aria-label="Local plugin source alias"
						value={editor.pathAlias}
						onchange={(event) =>
							selectPathAlias(
								(event.currentTarget as HTMLSelectElement).value as ConfigFixState['pathAlias']
							)}
						disabled={editor.state === 'loading' || editor.state === 'saving'}
					>
						<option value="hpath">hpath</option>
						<option value="HOUDINI_PATH">HOUDINI_PATH</option>
					</select>
				</label>
			</div>
		</section>

		{#if folderActionMessage}
			<p class="developer-status is-success" aria-live="polite">{folderActionMessage}</p>
		{:else if folderActionError}
			<p class="developer-status is-error" role="alert">{folderActionError}</p>
		{/if}

		{#if editor.message}
			<p
				class={['developer-status', `is-${editor.state === 'error' ? 'error' : 'success'}`]}
				aria-live="polite"
			>
				{editor.message}
				{#if editor.packagePath}
					<span class="developer-package-path">{editor.packagePath}</span>
				{/if}
			</p>
		{/if}
		{#if pathValidationMessage}
			<p
				class={['developer-status', { 'is-warning': missingPaths.length > 0 }]}
				role={missingPaths.length > 0 ? 'alert' : 'status'}
				aria-live="polite"
			>
				{pathValidationMessage}
				{#if missingPathValues.length}
					<span class="developer-package-path">{missingPathValues.join(', ')}</span>
				{/if}
			</p>
		{/if}

		{#if packageFile || existingConfigFound}
			<section class="developer-workspace" aria-label="Developer manifest workspace">
				<header class="developer-workspace-header">
					<div>
						<p>Package manifest</p>
						<strong>{normalizePackageFile(packageFile)}</strong>
					</div>
					<div class="developer-mode-switch">
						<span id="developer-config-edit-mode-label">Edit mode</span>
						<div role="radiogroup" aria-labelledby="developer-config-edit-mode-label">
							<label class={editMode === 'controls' ? 'is-selected' : ''}>
								<input
									type="radio"
									name="developer-config-edit-mode"
									value="controls"
									checked={editMode === 'controls'}
									disabled={editor.state === 'loading' || editor.state === 'saving'}
									onchange={() => setEditMode('controls')}
								/>
								<span>Controls</span>
							</label>
							<label class={editMode === 'manual' ? 'is-selected' : ''}>
								<input
									type="radio"
									name="developer-config-edit-mode"
									value="manual"
									checked={editMode === 'manual'}
									disabled={editor.state === 'loading' || editor.state === 'saving'}
									onchange={() => setEditMode('manual')}
								/>
								<span>JSON</span>
							</label>
						</div>
					</div>
				</header>

				{#if editMode === 'manual' && (manualModeError || manualConfigError)}
					<p class="developer-mode-error" role="alert">
						{manualModeError || manualConfigError}
					</p>
				{/if}

				<div class="developer-editor-grid">
					<div class="developer-left-column">
						<section
							class="developer-compatibility"
							aria-labelledby="developer-compatibility-title"
						>
							<div class="developer-compatibility-heading">
								<div>
									<p>Package compatibility</p>
									<h3 id="developer-compatibility-title">Control when this package loads</h3>
								</div>
								<label>
									<span>Apply to</span>
									<select
										aria-label="Compatibility target"
										value={compatibilityTarget}
										onchange={(event) =>
											(compatibilityTarget = (event.currentTarget as HTMLSelectElement).value as
												'enable' | 'load_package_once')}
										disabled={editor.state === 'saving'}
									>
										<option value="enable">enable</option>
										<option value="load_package_once">load_package_once</option>
									</select>
								</label>
							</div>

							<div
								class="developer-compatibility-scope"
								role="radiogroup"
								aria-label="Compatibility scope"
							>
								<button
									type="button"
									role="radio"
									aria-checked={compatibilityScope === 'all'}
									class={compatibilityScope === 'all' ? 'is-selected' : ''}
									onclick={() => setCompatibilityScope('all')}
									disabled={editor.state === 'saving'}
								>
									All builds
								</button>
								<button
									type="button"
									role="radio"
									aria-checked={compatibilityScope === 'selected'}
									class={compatibilityScope === 'selected' ? 'is-selected' : ''}
									onclick={() => setCompatibilityScope('selected')}
									disabled={editor.state === 'saving'}
								>
									Multiple installs
								</button>
								<button
									type="button"
									role="radio"
									aria-checked={compatibilityScope === 'custom'}
									class={compatibilityScope === 'custom' ? 'is-selected' : ''}
									onclick={() => setCompatibilityScope('custom')}
									disabled={editor.state === 'saving'}
								>
									Custom
								</button>
							</div>

							{#if compatibilityScope === 'selected'}
								<div class="developer-version-options" aria-label="Houdini versions">
									{#each compatibilityInstallOptions as option (option.version)}
										<label>
											<input
												type="checkbox"
												checked={compatibilitySelectedVersions.includes(option.version)}
												onchange={(event) =>
													toggleCompatibilityVersion(
														option.version,
														(event.currentTarget as HTMLInputElement).checked
													)}
												disabled={editor.state === 'saving'}
											/>
											<span>
												<strong>{option.label}</strong>
												<code>{option.version}</code>
											</span>
										</label>
									{/each}
									<button
										type="button"
										class="developer-secondary-button"
										disabled={!compatibilitySelectedExpression || editor.state === 'saving'}
										onclick={applySelectedCompatibilityVersions}
									>
										Apply selected versions
									</button>
								</div>
							{/if}

							<div class="developer-compatibility-presets" aria-label="Compatibility presets">
								<button
									type="button"
									onclick={() => applyCompatibilityPreset('all')}
									disabled={editor.state === 'saving'}
								>
									All builds
								</button>
								<button
									type="button"
									onclick={() => applyCompatibilityPreset('major')}
									disabled={!selectedInstall || editor.state === 'saving'}
								>
									This major
								</button>
								<button
									type="button"
									onclick={() => applyCompatibilityPreset('exact')}
									disabled={!selectedInstall || editor.state === 'saving'}
								>
									This build
								</button>
								<button
									type="button"
									onclick={() => applyCompatibilityPreset('windows')}
									disabled={editor.state === 'saving'}
								>
									Windows
								</button>
								<button
									type="button"
									onclick={() => applyCompatibilityPreset('linux')}
									disabled={editor.state === 'saving'}
								>
									Linux
								</button>
								<button
									type="button"
									onclick={() => applyCompatibilityPreset('macos')}
									disabled={editor.state === 'saving'}
								>
									macOS
								</button>
							</div>

							<div class="developer-expression-builder">
								<label>
									<span>Keyword</span>
									<select
										aria-label="Expression keyword"
										value={compatibilityKeyword}
										onchange={(event) =>
											(compatibilityKeyword = (event.currentTarget as HTMLSelectElement)
												.value as CompatibilityKeyword)}
										disabled={editor.state === 'saving'}
									>
										{#each houdiniPackageExpressionKeywords as keyword (keyword)}
											<option value={keyword}>{keyword}</option>
										{/each}
										<option value="environment">Environment variable</option>
									</select>
								</label>
								{#if compatibilityKeyword === 'environment'}
									<label>
										<span>Variable</span>
										<input
											type="text"
											aria-label="Expression environment variable"
											placeholder="USE_PLUGIN"
											bind:value={compatibilityEnvironmentName}
											disabled={editor.state === 'saving'}
										/>
									</label>
								{/if}
								<label>
									<span>Operator</span>
									<select
										aria-label="Expression operator"
										value={compatibilityOperator}
										onchange={(event) =>
											(compatibilityOperator = (event.currentTarget as HTMLSelectElement)
												.value as HoudiniPackageExpressionOperator)}
										disabled={editor.state === 'saving'}
									>
										{#each houdiniPackageExpressionOperators as operator (operator)}
											<option value={operator}>{operator}</option>
										{/each}
									</select>
								</label>
								<label>
									<span>Value</span>
									<input
										type="text"
										aria-label="Expression value"
										placeholder={compatibilityKeyword === 'houdini_os'
											? 'windows'
											: compatibilityKeyword === 'houdini_python'
												? 'python3.11'
												: compatibilityKeyword === 'houdini_platform_build'
													? 'gcc.12.2'
													: compatibilityKeyword === 'environment'
														? 'TRUE'
														: '22.0'}
										bind:value={compatibilityValue}
										disabled={editor.state === 'saving'}
									/>
								</label>
							</div>

							<div class="developer-expression-result">
								<code>{compatibilityExpression || 'Complete the expression fields'}</code>
								<button
									type="button"
									class="developer-secondary-button"
									disabled={!compatibilityExpression || editor.state === 'saving'}
									onclick={applyCompatibilityExpression}
								>
									Apply expression
								</button>
							</div>
						</section>
						<ConfigFixesPanel
							bind:state={editor}
							disabled={editor.state === 'loading' ||
								editor.state === 'saving' ||
								editMode === 'manual'}
							idPrefix="developer-config"
							layout="stacked"
							highlightedControllerId={hoveredConfigController}
						/>
						{#if editMode === 'controls'}
							<PackageConfigControls
								config={editor.config}
								disabled={editor.state === 'loading' || editor.state === 'saving'}
								onChange={updateEditorConfig}
							/>
						{:else}
							<div class="developer-json-guidance">
								<p>Manual JSON</p>
								<span
									>Edit the manifest directly in the preview. Invalid JSON must be fixed before
									saving.</span
								>
							</div>
						{/if}
					</div>

					<div class="developer-preview-column">
						<ConfigPreviewPanel
							originalText={editMode === 'manual'
								? manualConfigOriginalText
								: JSON.stringify(editor.config, null, 2)}
							previewText={editMode === 'manual' ? manualConfigText : targetConfigPreview}
							evaluatedVariables={selectedInstall?.variables ?? {}}
							issueKinds={[
								...(editor.migrateLegacyPath || editor.config.path !== undefined
									? ['deprecated-path']
									: []),
								...(editor.pathAliasConflict ? ['duplicate-path-aliases'] : []),
								...(editor.pathAliasLocationIssue ? ['invalid-path-alias-location'] : [])
							]}
							issueDescriptions={configIssueDescriptions}
							highlightedControllerId={hoveredConfigController}
							editable={editMode === 'manual'}
							{missingPaths}
							{missingPathValues}
							onReset={resetChanges}
							onEdit={editMode === 'manual' ? updateManualConfigText : undefined}
							onLockedRangeHover={(range) =>
								(hoveredConfigController = range?.controllerId ?? null)}
							disabled={editor.state === 'saving'}
							loading={editor.state === 'loading'}
						/>
						<div class="developer-actions">
							<button
								type="button"
								class="developer-save-button"
								disabled={!canSave}
								onclick={saveConfig}
							>
								{editor.state === 'saving' ? 'Saving...' : 'Save package config'}
							</button>
						</div>
					</div>
				</div>
			</section>
		{:else}
			<section class="developer-empty" aria-label="Developer setup overview">
				<p class="developer-empty-eyebrow">Manifest setup</p>
				<h2>Start with a target and local source</h2>
				<p>
					Create a draft for this install, or load an existing <code>.json</code> package manifest.
				</p>
				<div class="developer-empty-steps">
					<div>
						<span>01</span><strong>Choose target</strong>
						<p>Pick the Houdini install and user package directory.</p>
					</div>
					<div>
						<span>02</span><strong>Add local source</strong>
						<p>Point the manifest at the plugin folder on this machine.</p>
					</div>
					<div>
						<span>03</span><strong>Edit and save</strong>
						<p>Use controls or JSON, then write the package manifest.</p>
					</div>
				</div>
			</section>
		{/if}
	{/if}
</div>

<style>
	.developer-page {
		max-width: 1180px;
		margin: 0 auto;
		padding: 24px 0 48px;
	}

	.developer-heading {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 24px;
		margin-bottom: 18px;
	}

	.developer-heading h1 {
		margin: 2px 0 5px;
		font-size: clamp(24px, 3vw, 32px);
		line-height: 1;
	}

	.developer-heading p,
	.developer-status,
	.developer-mode-error,
	.developer-empty p,
	.developer-empty-steps p {
		margin: 0;
		color: var(--text-dim);
	}

	.developer-eyebrow,
	.developer-empty-eyebrow {
		color: var(--accent-orange);
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}

	.developer-docs-link {
		margin-left: 7px;
		color: var(--text-muted);
		font-size: 11px;
		text-decoration-thickness: 1px;
		text-underline-offset: 3px;
	}

	.developer-docs-link:hover,
	.developer-docs-link:focus-visible {
		color: var(--text);
	}

	.developer-primary-button,
	.developer-secondary-button,
	.developer-text-button,
	.developer-save-button {
		display: inline-flex;
		min-height: 36px;
		align-items: center;
		justify-content: center;
		gap: 7px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.04);
		color: var(--text);
		cursor: pointer;
		padding: 8px 12px;
	}

	.developer-primary-button,
	.developer-save-button {
		border-color: color-mix(in srgb, var(--accent-orange) 62%, var(--line));
		background: color-mix(in srgb, var(--accent-orange) 14%, transparent);
	}

	.developer-text-button {
		min-height: 30px;
		justify-self: start;
		padding: 6px 8px;
		border-color: transparent;
		background: transparent;
		color: var(--text-muted);
	}

	.developer-text-button:hover:not(:disabled),
	.developer-text-button:focus-visible {
		border-color: var(--line);
		background: rgba(255, 255, 255, 0.04);
		color: var(--text);
		outline: none;
	}

	button:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.developer-target {
		display: grid;
		grid-template-columns: minmax(240px, 1fr) minmax(220px, 0.9fr) minmax(260px, 1.2fr);
		margin-bottom: 14px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: linear-gradient(135deg, rgba(255, 255, 255, 0.025), rgba(255, 255, 255, 0.012));
		overflow: hidden;
	}

	.developer-target-section {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 8px;
		padding: 14px;
	}

	.developer-target-section + .developer-target-section {
		border-left: 1px solid var(--line);
	}

	.developer-target-section label {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 6px;
		color: var(--text-dim);
		font-size: 11px;
	}

	.developer-section-label {
		margin: 0 0 2px;
		color: var(--text-muted);
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.developer-target-section input,
	.developer-target-section select {
		width: 100%;
		min-height: 38px;
		box-sizing: border-box;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: var(--surface);
		color: var(--text);
		padding: 8px 10px;
	}

	.developer-directory {
		min-height: 16px;
		margin: 0;
		overflow: hidden;
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.developer-target-section .developer-secondary-button {
		align-self: start;
		margin-top: 1px;
	}

	.developer-status {
		margin-bottom: 12px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: 6px;
	}

	.developer-status.is-error,
	.developer-mode-error {
		border-color: rgba(235, 99, 99, 0.45);
		color: #f2a2a2;
	}

	.developer-status.is-success {
		border-color: rgba(113, 178, 137, 0.38);
		color: #a6cbb1;
	}

	.developer-status.is-warning {
		border-color: rgba(240, 138, 36, 0.42);
		color: var(--hpm-warning-text);
	}

	.developer-package-path {
		display: block;
		margin-top: 4px;
		overflow-wrap: anywhere;
		color: var(--text-muted);
		font-family: monospace;
		font-size: 11px;
	}

	.developer-empty {
		margin-top: 16px;
		padding: 28px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background:
			radial-gradient(circle at 85% 20%, rgba(57, 155, 130, 0.08), transparent 18rem),
			rgba(255, 255, 255, 0.012);
	}

	.developer-empty h2 {
		margin: 5px 0 7px;
		font-size: 20px;
	}

	.developer-empty code {
		color: var(--text-muted);
	}

	.developer-empty-steps {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 10px;
		margin-top: 22px;
	}

	.developer-empty-steps div {
		min-height: 96px;
		padding: 14px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: rgba(0, 0, 0, 0.12);
	}

	.developer-empty-steps span {
		display: block;
		margin-bottom: 12px;
		color: var(--accent-orange);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
	}

	.developer-empty-steps strong {
		display: block;
		margin-bottom: 5px;
		font-size: 13px;
	}

	.developer-workspace {
		margin-top: 16px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.012);
		overflow: hidden;
	}

	.developer-workspace-header {
		display: flex;
		min-height: 54px;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 8px 12px 8px 14px;
		border-bottom: 1px solid var(--line);
	}

	.developer-workspace-header p {
		margin: 0 0 3px;
		color: var(--text-dim);
		font-size: 10px;
		text-transform: uppercase;
	}

	.developer-workspace-header strong {
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
	}

	.developer-compatibility {
		display: grid;
		gap: 10px;
		margin-bottom: 10px;
		padding: 12px;
		border: 1px solid rgba(57, 155, 130, 0.38);
		border-radius: 6px;
		background:
			linear-gradient(135deg, rgba(57, 155, 130, 0.07), transparent 65%), rgba(0, 0, 0, 0.12);
	}

	.developer-compatibility-heading,
	.developer-expression-result {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.developer-compatibility-heading p {
		margin: 0 0 3px;
		color: var(--text-dim);
		font-size: 10px;
		text-transform: uppercase;
	}

	.developer-compatibility-heading h3 {
		margin: 0;
		font-size: 13px;
	}

	.developer-compatibility-heading label {
		display: grid;
		gap: 4px;
		color: var(--text-dim);
		font-size: 10px;
	}

	.developer-compatibility-scope {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 5px;
		padding: 4px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(0, 0, 0, 0.1);
	}

	.developer-compatibility-scope button {
		min-height: 32px;
		border: 1px solid transparent;
		border-radius: 4px;
		background: transparent;
		color: var(--text-dim);
		font-size: 10px;
		cursor: pointer;
	}

	.developer-compatibility-scope button.is-selected {
		border-color: rgba(57, 155, 130, 0.42);
		background: rgba(57, 155, 130, 0.12);
		color: var(--text);
	}

	.developer-version-options {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 5px;
	}

	.developer-version-options label {
		display: grid;
		grid-template-columns: 16px minmax(0, 1fr);
		align-items: center;
		gap: 7px;
		min-height: 38px;
		padding: 6px 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.018);
		cursor: pointer;
	}

	.developer-version-options label:has(input:checked) {
		border-color: rgba(57, 155, 130, 0.48);
		background: rgba(57, 155, 130, 0.08);
	}

	.developer-version-options label input {
		margin: 0;
		accent-color: #399b82;
	}

	.developer-version-options label span {
		display: grid;
		min-width: 0;
		gap: 2px;
	}

	.developer-version-options label strong {
		font-size: 10px;
	}

	.developer-version-options label code {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 9px;
	}

	.developer-version-options .developer-secondary-button {
		grid-column: 1 / -1;
		justify-self: start;
	}

	.developer-compatibility-heading select,
	.developer-expression-builder select,
	.developer-expression-builder input {
		min-height: 32px;
		box-sizing: border-box;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface);
		color: var(--text);
		padding: 6px 8px;
		font: inherit;
		font-size: 11px;
	}

	.developer-compatibility-presets {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 5px;
	}

	.developer-compatibility-presets button {
		min-height: 30px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.025);
		color: var(--text-muted);
		font-size: 10px;
		cursor: pointer;
	}

	.developer-compatibility-presets button:hover:not(:disabled),
	.developer-compatibility-presets button:focus-visible {
		border-color: rgba(57, 155, 130, 0.55);
		background: rgba(57, 155, 130, 0.09);
		color: var(--text);
		outline: none;
	}

	.developer-expression-builder {
		display: grid;
		grid-template-columns: minmax(0, 1.3fr) 84px minmax(0, 1fr);
		gap: 6px;
	}

	.developer-expression-builder:has([aria-label='Expression environment variable']) {
		grid-template-columns: minmax(0, 1fr) minmax(90px, 0.8fr) 84px minmax(0, 1fr);
	}

	.developer-expression-builder label {
		display: grid;
		min-width: 0;
		gap: 4px;
		color: var(--text-dim);
		font-size: 10px;
	}

	.developer-expression-builder select,
	.developer-expression-builder input {
		width: 100%;
	}

	.developer-expression-result {
		align-items: flex-start;
		padding-top: 8px;
		border-top: 1px solid var(--line);
	}

	.developer-expression-result code {
		min-width: 0;
		overflow-wrap: anywhere;
		color: #a9d7c8;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
	}

	.developer-mode-switch {
		display: flex;
		align-items: center;
		gap: 9px;
		color: var(--text-dim);
		font-size: 11px;
	}

	.developer-mode-switch [role='radiogroup'] {
		display: flex;
		border: 1px solid var(--line);
		border-radius: 5px;
		overflow: hidden;
	}

	.developer-mode-switch label {
		display: flex;
		align-items: center;
		gap: 5px;
		padding: 7px 9px;
		cursor: pointer;
	}

	.developer-mode-switch label.is-selected {
		background: rgba(255, 255, 255, 0.06);
		color: var(--text);
	}

	.developer-mode-switch input {
		margin: 0;
	}

	.developer-mode-error {
		margin: 10px 12px 0;
		padding: 8px 10px;
		border-style: solid;
		border-width: 1px;
		border-radius: 5px;
	}

	.developer-editor-grid {
		display: grid;
		grid-template-columns: minmax(280px, 0.72fr) minmax(420px, 1.28fr);
		gap: 14px;
		align-items: start;
		padding: 12px;
	}

	.developer-left-column,
	.developer-preview-column {
		min-width: 0;
	}

	.developer-json-guidance {
		margin-top: 10px;
		padding: 14px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: rgba(0, 0, 0, 0.12);
	}

	.developer-json-guidance p {
		margin: 0 0 5px;
		font-size: 12px;
		font-weight: 700;
	}

	.developer-json-guidance span {
		color: var(--text-dim);
		font-size: 11px;
	}

	.developer-actions {
		display: flex;
		justify-content: flex-end;
		margin-top: 10px;
	}

	@media (max-width: 980px) {
		.developer-target {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.developer-target-section:last-child {
			grid-column: 1 / -1;
			border-top: 1px solid var(--line);
			border-left: 0;
		}

		.developer-editor-grid {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 620px) {
		.developer-heading,
		.developer-workspace-header {
			align-items: flex-start;
			flex-direction: column;
		}

		.developer-target {
			grid-template-columns: 1fr;
		}

		.developer-target-section + .developer-target-section {
			border-top: 1px solid var(--line);
			border-left: 0;
		}

		.developer-target-section:last-child {
			grid-column: auto;
		}

		.developer-empty-steps {
			grid-template-columns: 1fr;
		}

		.developer-mode-switch {
			width: 100%;
			justify-content: space-between;
		}

		.developer-compatibility-heading,
		.developer-expression-result {
			align-items: flex-start;
			flex-direction: column;
		}

		.developer-expression-builder,
		.developer-expression-builder:has([aria-label='Expression environment variable']) {
			grid-template-columns: 1fr;
		}

		.developer-compatibility-presets {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.developer-compatibility-scope,
		.developer-version-options {
			grid-template-columns: 1fr;
		}

		.developer-version-options .developer-secondary-button {
			grid-column: auto;
		}
	}
</style>
