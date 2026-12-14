<script lang="ts">
	import { onMount } from 'svelte';
	import {
		fetchHoudiniDiscovery,
		fetchHoudiniDiscoverySnapshot,
		runHoudiniPluginAction
	} from '#lib/houdini/client.ts';
	import { packageConfigIssues } from '#lib/houdini/known-issues.ts';
	import { applyPackageConfigFixes } from '#lib/houdini/package-config-fixes.ts';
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

	function resetManualState(text: string): void {
		editMode = 'controls';
		manualConfigText = text;
		manualConfigOriginalText = text;
		manualModeError = '';
	}

	function resetChanges(): void {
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

	async function loadConfig(): Promise<void> {
		const manifest = normalizePackageFile(packageFile);
		if (!selectedInstallId || !manifest || editor.state === 'saving') return;
		packageFile = manifest;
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
	<div class="developer-heading">
		<div>
			<p class="developer-eyebrow">Plugin developer</p>
			<h1>Developer config</h1>
			<p>
				Create or manage a package manifest in the selected Houdini install's user package
				directory.
			</p>
		</div>
		<button type="button" class="developer-secondary-button" onclick={createDraft}>
			Create draft
		</button>
	</div>

	{#if loadingState === 'loading'}
		<p class="developer-status" aria-live="polite">Loading Houdini installs...</p>
	{:else if loadingState === 'error'}
		<p class="developer-status is-error" role="alert">{loadingError}</p>
	{:else}
		<section class="developer-fields" aria-label="Developer package inputs">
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
			<label>
				<span>Local plugin source</span>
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
				<span>Local plugin source alias</span>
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
			<button
				type="button"
				class="developer-load-button"
				disabled={editor.state === 'loading' ||
					editor.state === 'saving' ||
					!normalizePackageFile(packageFile)}
				onclick={loadConfig}
			>
				Load existing
			</button>
		</section>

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

		{#if packageFile || existingConfigFound}
			<div class="developer-editor-grid">
				<div class="developer-left-column">
					<ConfigFixesPanel
						bind:state={editor}
						disabled={editor.state === 'loading' ||
							editor.state === 'saving' ||
							editMode === 'manual'}
						idPrefix="developer-config"
						layout="stacked"
						highlightedControllerId={hoveredConfigController}
					/>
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
								<span>Control mode</span>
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
								<span>Manual edit</span>
							</label>
						</div>
					</div>
					{#if editMode === 'manual' && (manualModeError || manualConfigError)}
						<p class="developer-mode-error" role="alert">
							{manualModeError || manualConfigError}
						</p>
					{/if}
					{#if editMode === 'controls'}
						<PackageConfigControls
							config={editor.config}
							disabled={editor.state === 'loading' || editor.state === 'saving'}
							onChange={updateEditorConfig}
						/>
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
						margin-bottom: 20px;
					}

					.developer-heading h1 {
						margin: 2px 0 6px;
						font-size: 24px;
					}

					.developer-heading p,
					.developer-status,
					.developer-mode-error {
						margin: 0;
						color: var(--text-dim);
					}

					.developer-eyebrow {
						color: var(--accent-orange);
						font-size: 11px;
						font-weight: 700;
						letter-spacing: 0.08em;
						text-transform: uppercase;
					}

					.developer-fields {
						display: grid;
						grid-template-columns:
							minmax(160px, 0.8fr) minmax(180px, 1fr) minmax(220px, 1.5fr)
							minmax(150px, 0.8fr) auto;
						align-items: end;
						gap: 12px;
						margin-bottom: 16px;
						padding: 14px;
						border: 1px solid var(--line);
						border-radius: 8px;
						background: rgba(255, 255, 255, 0.018);
					}

					.developer-fields label {
						display: flex;
						min-width: 0;
						flex-direction: column;
						gap: 7px;
						color: var(--text-dim);
						font-size: 12px;
					}

					.developer-fields input,
					.developer-fields select,
					.developer-mode-switch input {
						min-height: 36px;
					}

					.developer-fields input,
					.developer-fields select {
						width: 100%;
						box-sizing: border-box;
						border: 1px solid var(--line);
						border-radius: 5px;
						background: var(--surface);
						color: var(--text);
						padding: 8px 10px;
					}

					.developer-secondary-button,
					.developer-load-button,
					.developer-save-button {
						min-height: 36px;
						border: 1px solid var(--line);
						border-radius: 5px;
						background: rgba(255, 255, 255, 0.04);
						color: var(--text);
						cursor: pointer;
						padding: 8px 12px;
					}

					.developer-load-button {
						white-space: nowrap;
					}

					.developer-save-button {
						border-color: color-mix(in srgb, var(--accent-orange) 60%, var(--line));
						background: color-mix(in srgb, var(--accent-orange) 16%, transparent);
					}

					button:disabled {
						cursor: not-allowed;
						opacity: 0.55;
					}

					.developer-status {
						margin-bottom: 12px;
						padding: 10px 12px;
						border: 1px solid var(--line);
						border-radius: 6px;
					}

					.developer-status.is-error {
						border-color: rgba(235, 99, 99, 0.45);
						color: #f2a2a2;
					}

					.developer-status.is-success {
						border-color: rgba(113, 178, 137, 0.38);
						color: #a6cbb1;
					}

					.developer-package-path {
						display: block;
						margin-top: 4px;
						overflow-wrap: anywhere;
						color: var(--text-muted);
						font-family: monospace;
						font-size: 11px;
					}

					.developer-editor-grid {
						display: grid;
						grid-template-columns: minmax(260px, 0.75fr) minmax(420px, 1.25fr);
						gap: 16px;
						align-items: start;
					}

					.developer-left-column,
					.developer-preview-column {
						min-width: 0;
					}

					.developer-mode-switch {
						display: flex;
						align-items: center;
						justify-content: space-between;
						gap: 12px;
						margin-bottom: 10px;
						color: var(--text-dim);
						font-size: 12px;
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
						gap: 6px;
						padding: 7px 9px;
						cursor: pointer;
					}

					.developer-mode-switch label.is-selected {
						background: rgba(255, 255, 255, 0.06);
						color: var(--text);
					}

					.developer-mode-switch input {
						min-height: 0;
						margin: 0;
					}

					.developer-mode-error {
						margin-bottom: 10px;
						color: #f2a2a2;
					}

					.developer-actions {
						display: flex;
						justify-content: flex-end;
					}

					@media (max-width: 980px) {
						.developer-fields {
							grid-template-columns: repeat(2, minmax(0, 1fr));
						}

						.developer-editor-grid {
							grid-template-columns: 1fr;
						}
					}

					@media (max-width: 560px) {
						.developer-heading {
							align-items: flex-start;
							flex-direction: column;
						}

						.developer-fields {
							grid-template-columns: 1fr;
						}
					}
				</style>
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
						onReset={resetChanges}
						onEdit={editMode === 'manual' ? updateManualConfigText : undefined}
						onLockedRangeHover={(range) => (hoveredConfigController = range?.controllerId ?? null)}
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
		{/if}
	{/if}
</div>
