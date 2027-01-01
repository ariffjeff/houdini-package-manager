<script lang="ts">
	import ChoiceButtons from './ChoiceButtons.svelte';
	import { loadPathEntries, editLoadPath } from './load-path';
	import EnableControl from './EnableControl.svelte';
	import SearchPicker, { type Choice } from '../plugin-install/SearchPicker.svelte';
	import HoudiniCondition from '../houdini/HoudiniCondition.svelte';
	import { isObject } from '../houdini/package-evaluation';
	const dependencyId = $props.id();
	import {
		ArrowDownToLine,
		FolderOpen,
		LoaderCircle,
		Plus,
		Redo2,
		RotateCcw,
		Trash2,
		TriangleAlert,
		Undo2
	} from '@lucide/svelte';
	import CheckboxToggle from '#lib/CheckboxToggle.svelte';
	import {
		clonePackageConfig,
		knownPackageConfigKeys,
		updatePackageConfigValue,
		type HoudiniPackageConfigKey
	} from '#lib/houdini/package-config-schema.ts';

	type Props = {
		standalone?: boolean;
		initialConfig?: Record<string, unknown>;
		versions?: string[];
		packageNames?: string[];
		loadPaths?: Choice[];
		config: Record<string, unknown>;
		disabled?: boolean;
		onChange?: (config: Record<string, unknown>) => void;
		highlightedControllerId?: string | null;
		destinationChoice?: string;
		customDestination?: string;
		remoteSourceOptions?: readonly string[];
		existingPluginPathOptions?: readonly string[];
		hpmPluginDestination?: string;
		hpmPluginFolderExists?: boolean | null;
		hpmPluginParentPath?: string;
		hpmFolderActionState?: 'idle' | 'working' | 'success' | 'error';
		hpmFolderActionMessage?: string;
		customDestinationChanged?: boolean;
		onDestinationChange?: (choice: string) => void;
		onCustomDestinationChange?: (value: string) => void;
		onActivateCustomDestination?: () => void;
		onResetCustomDestination?: () => void;
		onOpenHpmPluginFolder?: () => void;
		pathAlias?: 'hpath' | 'HOUDINI_PATH';
		onPathAliasChange?: (alias: 'hpath' | 'HOUDINI_PATH') => void;
		livePathValidationState?: 'idle' | 'validating' | 'ready';
	};

	type EditableKey = Exclude<HoudiniPackageConfigKey, 'path' | 'hpath'>;
	type ControlKind = 'boolean' | 'integer' | 'list' | 'environment';
	type ControlDefinition = {
		key: EditableKey;
		label: string;
		description: string;
		kind: ControlKind;
		defaultValue: unknown;
	};

	type JsonShape = 'array' | 'object' | 'string' | 'number' | 'boolean' | 'null' | 'undefined';
	type JsonDraft = {
		source: string;
		text: string;
		error: string;
	};

	type EnvironmentVariableRow = {
		id: string;
		kind: 'variable';
		name: string;
		value: unknown;
		arrayIndex?: number;
	};

	type EnvironmentAdvancedRow = {
		id: string;
		kind: 'advanced';
		value: unknown;
		arrayIndex: number;
	};

	type EnvironmentRow = EnvironmentVariableRow | EnvironmentAdvancedRow;

	const controls: readonly ControlDefinition[] = [
		{
			key: 'enable',
			label: 'Enable package',
			description:
				'Optional. Controls whether Houdini loads this package; packages are loaded by default.',
			kind: 'boolean',
			defaultValue: true
		},
		{
			key: 'load_package_once',
			label: 'Load package once',
			description: 'Avoid loading this package more than once across package roots.',
			kind: 'boolean',
			defaultValue: false
		},
		{
			key: 'process_order',
			label: 'Process order',
			description: 'Sets the integer order Houdini uses when processing this package.',
			kind: 'integer',
			defaultValue: 0
		},
		{
			key: 'package_path',
			label: 'Package path',
			description:
				'Adds package search paths while preserving expressions and advanced operations.',
			kind: 'list',
			defaultValue: ''
		},
		{
			key: 'env',
			label: 'Environment',
			description: 'Adds environment variables contributed by this package.',
			kind: 'environment',
			defaultValue: []
		},
		{
			key: 'requires',
			label: 'Required packages',
			description: 'Lists package requirements or a Houdini condition expression.',
			kind: 'list',
			defaultValue: ''
		},
		{
			key: 'recommends',
			label: 'Recommended packages',
			description: 'Lists optional package recommendations or a Houdini condition expression.',
			kind: 'list',
			defaultValue: ''
		},
		{
			key: 'preload_libraries',
			label: 'Preload libraries',
			description: 'Lists libraries Houdini should load before the package.',
			kind: 'list',
			defaultValue: []
		},
		{
			key: 'show',
			label: 'Show package',
			description: 'Controls whether this package is shown in Houdini package views.',
			kind: 'boolean',
			defaultValue: true
		}
	];

	const destinationKeys = ['path', 'hpath', 'HOUDINI_PATH'] as const;
	const managedTopLevelKeys = new Set<string>(['hpm', 'version']);
	const editableKeySet = new Set<string>(controls.map((control) => control.key));

	let {
		standalone = false,
		initialConfig,
		versions = [],
		packageNames = [],
		loadPaths = [],
		config = $bindable(),
		disabled = false,
		onChange,
		highlightedControllerId = null,
		destinationChoice = 'custom',
		customDestination = '',
		remoteSourceOptions = [],
		existingPluginPathOptions = [],
		hpmPluginDestination = '',
		hpmPluginFolderExists = null,
		hpmPluginParentPath = '',
		hpmFolderActionState = 'idle',
		hpmFolderActionMessage = '',
		customDestinationChanged = false,
		onDestinationChange,
		onCustomDestinationChange,
		onActivateCustomDestination,
		onResetCustomDestination,
		onOpenHpmPluginFolder,
		pathAlias = 'hpath',
		onPathAliasChange,
		livePathValidationState = 'idle'
	}: Props = $props();

	let jsonDrafts = $state<Record<string, JsonDraft>>({});
	let preservedControlValues = $state<Record<string, unknown>>({});
	let historyPast = $state<unknown[]>([]);
	let historyFuture = $state<unknown[]>([]);
	let environmentHistoryObservedSignature = $state(environmentValueSignature(config.env));
	let environmentRows = $derived(readEnvironmentRows(config.env));
	let savedEnvPath = $state<{ before: unknown; after: string } | undefined>();
	let preservedPathValues = $state<Record<string, unknown>>({});
	const pathChoices = [
		{ value: 'hpath', label: 'hpath' },
		{ value: 'HOUDINI_PATH', label: 'HOUDINI_PATH' }
	] as const;
	let entries = $derived(loadPathEntries(config));
	function changed(key: string) {
		if (!initialConfig) return false;
		if (key === 'path') {
			const values = (paths: typeof entries) => paths.map(({ key, value }) => [key, value]);
			return (
				JSON.stringify(values(entries)) !== JSON.stringify(values(loadPathEntries(initialConfig)))
			);
		}
		return JSON.stringify(config[key]) !== JSON.stringify(initialConfig[key]);
	}
	let pathGroupVisible = $derived(hasPathConfigValue());
	let preservedEntries = $derived(
		Object.entries(config).filter(
			([key]) =>
				!editableKeySet.has(key) &&
				!destinationKeys.includes(key as (typeof destinationKeys)[number]) &&
				!managedTopLevelKeys.has(key)
		)
	);

	let historyMatches = $derived(
		environmentValueSignature(config.env) === environmentHistoryObservedSignature
	);
	let environmentHistoryPast = $derived(historyMatches ? historyPast : []);
	let environmentHistoryFuture = $derived(historyMatches ? historyFuture : []);

	function hasConfigValue(key: string): boolean {
		return Object.prototype.hasOwnProperty.call(config, key) && config[key] !== undefined;
	}

	function hasPathConfigValue(): boolean {
		if (hasConfigValue('path') || hasConfigValue('hpath') || hasConfigValue('HOUDINI_PATH')) {
			return true;
		}
		// Restore an explicitly removed top-level path before touching a separate env entry.
		if (standalone) return entries.length === 1 && !Object.keys(preservedPathValues).length;
		if (Array.isArray(config.env)) {
			return config.env.some(
				(entry) =>
					entry &&
					typeof entry === 'object' &&
					Object.prototype.hasOwnProperty.call(entry, 'HOUDINI_PATH')
			);
		}
		return Boolean(
			config.env &&
			typeof config.env === 'object' &&
			!Array.isArray(config.env) &&
			Object.prototype.hasOwnProperty.call(config.env, 'HOUDINI_PATH')
		);
	}

	function togglePathControl(): void {
		const present = hasPathConfigValue();
		const nextConfig = clonePackageConfig(config);
		if (standalone && present && entries.length === 1 && entries[0].index !== undefined) {
			const without = editLoadPath(config, entries[0], 'hpath');
			delete without.hpath;
			savedEnvPath = {
				before: cloneControlValue(config.env),
				after: environmentValueSignature(without.env)
			};
			onChange?.(without);
			return;
		}
		if (present) {
			savedEnvPath = undefined;
			preservedPathValues = {};
			for (const key of destinationKeys) {
				if (Object.prototype.hasOwnProperty.call(nextConfig, key)) {
					preservedPathValues[key] = cloneControlValue(nextConfig[key]);
					delete nextConfig[key];
				}
			}
		} else if (standalone) {
			if (Object.keys(preservedPathValues).length)
				Object.assign(nextConfig, clonePackageConfig(preservedPathValues));
			else if (savedEnvPath && savedEnvPath.after === environmentValueSignature(config.env))
				nextConfig.env = cloneControlValue(savedEnvPath.before);
			else nextConfig.hpath = '';
			savedEnvPath = undefined;
			preservedPathValues = {};
		} else {
			const preservedAliasValue = hasPreservedPathValue(pathAlias)
				? cloneControlValue(preservedPathValues[pathAlias])
				: Object.prototype.hasOwnProperty.call(preservedPathValues, 'path')
					? cloneControlValue(preservedPathValues.path)
					: Object.prototype.hasOwnProperty.call(preservedPathValues, 'hpath')
						? cloneControlValue(preservedPathValues.hpath)
						: Object.prototype.hasOwnProperty.call(preservedPathValues, 'HOUDINI_PATH')
							? cloneControlValue(preservedPathValues.HOUDINI_PATH)
							: destinationChoice === 'custom'
								? customDestination
								: destinationChoice;
			nextConfig[pathAlias] =
				typeof preservedAliasValue === 'string' && preservedAliasValue.trim()
					? preservedAliasValue
					: destinationChoice === 'custom'
						? customDestination
						: destinationChoice;
		}
		config = nextConfig;
		onChange?.(nextConfig);
	}

	function hasPreservedPathValue(alias: 'hpath' | 'HOUDINI_PATH'): boolean {
		return Object.prototype.hasOwnProperty.call(preservedPathValues, alias);
	}

	function enableEnvForHoudiniPath(): void {
		const nextConfig = clonePackageConfig(config);
		const destination = destinationChoice === 'custom' ? customDestination : destinationChoice;
		delete nextConfig.HOUDINI_PATH;
		delete nextConfig.hpath;
		if (Array.isArray(nextConfig.env) && nextConfig.env.length) {
			const firstEntry = nextConfig.env[0];
			if (firstEntry && typeof firstEntry === 'object') {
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
		config = nextConfig;
		onChange?.(nextConfig);
	}

	function commitConfigValue(key: EditableKey, value: unknown): void {
		const nextConfig = updatePackageConfigValue(config, key, value);
		config = nextConfig;
		onChange?.(nextConfig);
	}

	function cloneControlValue(value: unknown): unknown {
		return clonePackageConfig({ value }).value;
	}

	function hasPreservedControlValue(key: EditableKey): boolean {
		return Object.prototype.hasOwnProperty.call(preservedControlValues, key);
	}

	function toggleControl(control: ControlDefinition): void {
		if (hasConfigValue(control.key)) {
			preservedControlValues[control.key] = cloneControlValue(config[control.key]);
			commitConfigValue(control.key, undefined);
			return;
		}

		const value = hasPreservedControlValue(control.key)
			? cloneControlValue(preservedControlValues[control.key])
			: control.defaultValue;
		commitConfigValue(control.key, value);
	}

	function toggleBooleanCard(
		control: ControlDefinition,
		currentValue: unknown,
		event: MouseEvent
	): void {
		if ((event.target as HTMLElement).closest('input, button, select, textarea')) return;
		if (typeof currentValue === 'boolean') {
			commitConfigValue(control.key, !currentValue);
		}
	}

	function isRecord(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	function isStringList(value: unknown): value is string[] {
		return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
	}

	function isSimpleStringListValue(value: unknown): value is string | string[] {
		return typeof value === 'string' || isStringList(value);
	}

	function singleDependency(value: unknown) {
		if (typeof value === 'string') return value;
		if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') return value[0];
		if (isObject(value) && Object.keys(value).length === 1) {
			const item = Object.values(value)[0];
			if (typeof item === 'string') return item;
		}
		return undefined;
	}
	function listValues(value: string | string[]): string[] {
		return typeof value === 'string' ? [value] : value;
	}

	function listRowKey(key: EditableKey, index: number): string {
		return `${key}:${index}`;
	}

	function updateListItem(key: EditableKey, index: number, value: string): void {
		const currentValue = config[key];
		if (typeof currentValue === 'string' && index === 0) {
			commitConfigValue(key, value);
			return;
		}
		if (!isStringList(currentValue) || index >= currentValue.length) return;
		const nextValue = [...currentValue];
		nextValue[index] = value;
		commitConfigValue(key, nextValue);
	}

	function addListItem(key: EditableKey): void {
		const currentValue = config[key];
		if (typeof currentValue === 'string') {
			commitConfigValue(key, [currentValue, '']);
		} else if (isStringList(currentValue)) {
			commitConfigValue(key, [...currentValue, '']);
		}
	}

	function removeListItem(key: EditableKey, index: number): void {
		const currentValue = config[key];
		if (typeof currentValue === 'string' && index === 0) {
			commitConfigValue(key, undefined);
			return;
		}
		if (!isStringList(currentValue) || index >= currentValue.length) return;
		const nextValue = currentValue.filter((_, entryIndex) => entryIndex !== index);
		commitConfigValue(key, nextValue);
	}

	function jsonText(value: unknown): string {
		try {
			return JSON.stringify(value, null, 2) ?? 'null';
		} catch {
			return String(value);
		}
	}

	function jsonShape(value: unknown): JsonShape {
		if (Array.isArray(value)) return 'array';
		if (isRecord(value)) return 'object';
		if (typeof value === 'string') return 'string';
		if (typeof value === 'number') return 'number';
		if (typeof value === 'boolean') return 'boolean';
		if (value === null) return 'null';
		return 'undefined';
	}

	function jsonShapeLabel(shape: JsonShape): string {
		switch (shape) {
			case 'array':
				return 'a JSON array';
			case 'object':
				return 'a JSON object';
			case 'string':
				return 'a JSON string';
			case 'number':
				return 'a JSON number';
			case 'boolean':
				return 'a JSON boolean';
			case 'null':
				return 'JSON null';
			default:
				return 'valid JSON';
		}
	}

	function jsonDraftText(id: string, value: unknown): string {
		const source = jsonText(value);
		const draft = jsonDrafts[id];
		return draft?.source === source ? draft.text : source;
	}

	function jsonDraftError(id: string, value: unknown): string {
		const source = jsonText(value);
		const draft = jsonDrafts[id];
		return draft?.source === source ? draft.error : '';
	}

	function jsonErrorId(id: string): string {
		return `${id.replace(/[^A-Za-z0-9_-]/g, '-')}-json-error`;
	}

	function setJsonDraft(id: string, value: unknown, text: string, error: string): void {
		jsonDrafts[id] = { source: jsonText(value), text, error };
	}

	function clearJsonDraft(id: string): void {
		delete jsonDrafts[id];
	}

	function editJsonValue(
		id: string,
		currentValue: unknown,
		text: string,
		onValid: (value: unknown) => void
	): void {
		try {
			const nextValue = JSON.parse(text) as unknown;
			const expectedShape = jsonShape(currentValue);
			if (expectedShape !== 'undefined' && jsonShape(nextValue) !== expectedShape) {
				setJsonDraft(
					id,
					currentValue,
					text,
					`Keep this value as ${jsonShapeLabel(expectedShape)}.`
				);
				return;
			}
			clearJsonDraft(id);
			onValid(nextValue);
		} catch {
			setJsonDraft(id, currentValue, text, 'Enter valid JSON before applying this value.');
		}
	}

	function updateInteger(key: EditableKey, text: string): void {
		if (!text.trim()) return;
		const value = Number(text);
		if (Number.isInteger(value)) commitConfigValue(key, value);
	}

	function renamedEnvironmentRecord(
		entry: Record<string, unknown>,
		currentName: string,
		nextName: string
	): Record<string, unknown> {
		return Object.fromEntries(
			Object.entries(entry).map(([name, value]) => [name === currentName ? nextName : name, value])
		);
	}

	function readEnvironmentRows(value: unknown): EnvironmentRow[] {
		if (Array.isArray(value)) {
			const rows: EnvironmentRow[] = [];
			value.forEach((entry, arrayIndex) => {
				if (isRecord(entry)) {
					Object.entries(entry).forEach(([name, entryValue], variableIndex) => {
						rows.push({
							id: `array:${arrayIndex}:variable:${variableIndex}`,
							kind: 'variable',
							name,
							value: entryValue,
							arrayIndex
						});
					});
					return;
				}
				rows.push({
					id: `array:${arrayIndex}:advanced`,
					kind: 'advanced',
					value: entry,
					arrayIndex
				});
			});
			return rows;
		}
		if (isRecord(value)) {
			return Object.entries(value).map(([name, entryValue], variableIndex) => ({
				id: `record:${variableIndex}`,
				kind: 'variable' as const,
				name,
				value: entryValue
			}));
		}
		return [];
	}

	function environmentDraftId(rowId: string): string {
		return `env:${rowId}`;
	}

	function environmentNames(value: unknown): string[] {
		return readEnvironmentRows(value)
			.filter((row): row is EnvironmentVariableRow => row.kind === 'variable')
			.map((row) => row.name);
	}

	function nextEnvironmentName(value: unknown): string {
		const names = new Set(environmentNames(value));
		let name = 'NEW_VARIABLE';
		let suffix = 1;
		while (names.has(name)) {
			name = `NEW_VARIABLE_${suffix}`;
			suffix += 1;
		}
		return name;
	}

	function clonedEnvironment(): unknown {
		return clonePackageConfig({ env: config.env }).env;
	}

	function cloneEnvironmentSnapshot(value: unknown): unknown {
		return clonePackageConfig({ env: value }).env;
	}

	function environmentValueSignature(value: unknown): string {
		try {
			return JSON.stringify(value) ?? 'undefined';
		} catch {
			return String(value);
		}
	}

	function applyEnvironmentHistorySnapshot(snapshot: unknown): void {
		const nextSnapshot = cloneEnvironmentSnapshot(snapshot);
		environmentHistoryObservedSignature = environmentValueSignature(nextSnapshot);
		commitConfigValue('env', nextSnapshot);
	}

	function undoEnvironmentChange(): void {
		if (disabled || !environmentHistoryPast.length) return;
		const previous = environmentHistoryPast.at(-1);
		const current = cloneEnvironmentSnapshot(config.env);
		historyPast = environmentHistoryPast.slice(0, -1);
		historyFuture = [current, ...environmentHistoryFuture];
		applyEnvironmentHistorySnapshot(previous);
	}

	function redoEnvironmentChange(): void {
		if (disabled || !environmentHistoryFuture.length) return;
		const next = environmentHistoryFuture[0];
		const current = cloneEnvironmentSnapshot(config.env);
		historyFuture = environmentHistoryFuture.slice(1);
		historyPast = [...environmentHistoryPast, current];
		applyEnvironmentHistorySnapshot(next);
	}

	function commitEnvironmentValue(mutator: (environment: unknown) => void): void {
		const before = cloneEnvironmentSnapshot(config.env);
		const nextEnvironment = clonedEnvironment();
		mutator(nextEnvironment);
		if (environmentValueSignature(before) === environmentValueSignature(nextEnvironment)) return;
		historyPast = [...environmentHistoryPast, before];
		historyFuture = [];
		environmentHistoryObservedSignature = environmentValueSignature(nextEnvironment);
		commitConfigValue('env', nextEnvironment);
	}

	function addEnvironmentRow(): void {
		const currentEnvironment = config.env;
		const name = nextEnvironmentName(currentEnvironment);
		if (Array.isArray(currentEnvironment)) {
			commitEnvironmentValue((environment) => {
				if (Array.isArray(environment)) environment.push({ [name]: '' });
			});
			return;
		}
		if (isRecord(currentEnvironment)) {
			commitEnvironmentValue((environment) => {
				if (isRecord(environment)) environment[name] = '';
			});
			return;
		}
		const before = cloneEnvironmentSnapshot(currentEnvironment);
		const nextEnvironment = [{ [name]: '' }];
		historyPast = [...environmentHistoryPast, before];
		historyFuture = [];
		environmentHistoryObservedSignature = environmentValueSignature(nextEnvironment);
		commitConfigValue('env', nextEnvironment);
	}

	function updateEnvironmentVariable(
		row: EnvironmentVariableRow,
		field: 'name' | 'value',
		nextValue: unknown
	): void {
		commitEnvironmentValue((environment) => {
			if (Array.isArray(environment)) {
				if (row.arrayIndex === undefined) return;
				const entry = environment[row.arrayIndex];
				if (!isRecord(entry)) return;
				if (field === 'name') {
					if (!nextValue || typeof nextValue !== 'string' || nextValue === row.name) return;
					if (Object.prototype.hasOwnProperty.call(entry, nextValue)) return;
					environment[row.arrayIndex] = renamedEnvironmentRecord(entry, row.name, nextValue);
				} else {
					entry[row.name] = nextValue;
				}
				return;
			}
			if (!isRecord(environment)) return;
			if (field === 'name') {
				if (!nextValue || typeof nextValue !== 'string' || nextValue === row.name) return;
				if (Object.prototype.hasOwnProperty.call(environment, nextValue)) return;
				const renamed = renamedEnvironmentRecord(environment, row.name, nextValue);
				for (const name of Object.keys(environment)) delete environment[name];
				Object.assign(environment, renamed);
			} else {
				environment[row.name] = nextValue;
			}
		});
	}

	function updateEnvironmentNumber(row: EnvironmentVariableRow, text: string): void {
		if (!text.trim()) return;
		const value = Number(text);
		if (Number.isFinite(value)) updateEnvironmentVariable(row, 'value', value);
	}

	function updateEnvironmentAdvanced(row: EnvironmentRow, value: unknown): void {
		if (row.kind === 'variable') {
			updateEnvironmentVariable(row, 'value', value);
			return;
		}
		commitEnvironmentValue((environment) => {
			if (Array.isArray(environment)) environment[row.arrayIndex] = value;
		});
	}

	function removeEnvironmentRow(row: EnvironmentRow): void {
		commitEnvironmentValue((environment) => {
			if (Array.isArray(environment)) {
				if (row.arrayIndex === undefined) return;
				if (row.kind === 'advanced') {
					environment.splice(row.arrayIndex, 1);
					return;
				}
				const entry = environment[row.arrayIndex];
				if (!isRecord(entry)) return;
				delete entry[row.name];
				if (!Object.keys(entry).length) environment.splice(row.arrayIndex, 1);
				return;
			}
			if (isRecord(environment) && row.kind === 'variable') delete environment[row.name];
		});
	}

	function displayValue(value: unknown): string {
		return jsonText(value).replace(/\s+/g, ' ').trim();
	}
	function jump(key: string) {
		const panel = document.getElementById(dependencyId + '-panel-' + key);
		if (!panel) return;
		panel.focus({ preventScroll: true });
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		panel.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
		panel.animate(
			[
				{ outline: '2px solid var(--accent-orange)' },
				{ outline: '2px solid var(--accent-orange)', offset: 0.62 },
				{ outline: '2px solid transparent' }
			],
			{ duration: reduced ? 500 : 1400 }
		);
	}
</script>

{#snippet shortcut(key: string, active: boolean)}
	<button
		type="button"
		class="jump"
		disabled={!active || disabled}
		aria-label={'Jump to ' + key}
		title={active ? 'Jump to ' + key : 'Enable ' + key + ' to jump to it'}
		onclick={() => jump(key)}><ArrowDownToLine size={14} /></button
	>
{/snippet}

<div class="package-config-controls">
	{#if controls.length}
		<section class="package-config-keyword-bank" aria-labelledby="package-keyword-bank-title">
			<strong id="package-keyword-bank-title">Package keys</strong>
			<span hidden id={dependencyId + '-modified'}>Modified</span>
			<div class="package-config-keyword-grid">
				<div class="keyword-pair">
					<button
						type="button"
						class={[
							'package-config-keyword',
							{ 'is-active': pathGroupVisible && hasPathConfigValue() }
						]}
						title={standalone
							? 'Add or remove the selected load path. Other environment variables are kept.'
							: 'Choose where the plugin source is installed.'}
						aria-label={standalone ? 'Top-level load paths' : 'Path: Choose plugin destination'}
						aria-describedby={changed('path') ? dependencyId + '-modified' : undefined}
						aria-pressed={pathGroupVisible}
						{disabled}
						onclick={togglePathControl}
					>
						{#if changed('path')}<span class="modified" title="modified"></span>{/if}Path
					</button>{@render shortcut('path', pathGroupVisible)}
				</div>
				{#each controls as control (control.key)}
					{@const present = hasConfigValue(control.key)}
					<div class="keyword-pair">
						<button
							type="button"
							class={['package-config-keyword', { 'is-active': present }]}
							title={control.description}
							aria-label={`${control.key}: ${control.description}`}
							aria-describedby={changed(control.key) ? dependencyId + '-modified' : undefined}
							aria-pressed={present}
							{disabled}
							onclick={() => toggleControl(control)}
						>
							{#if changed(control.key)}<span class="modified" title="modified"
								></span>{/if}{control.key}
						</button>{@render shortcut(control.key, present)}
					</div>
				{/each}
			</div>
		</section>
	{/if}

	<datalist id={dependencyId}
		>{#each packageNames as name (name)}<option value={name}></option>{/each}</datalist
	>
	<div class="package-config-card-list">
		{#if standalone && pathGroupVisible && entries.length}
			{@const entry = entries[0]}
			<section tabindex="-1" id={dependencyId + '-panel-path'} class="package-config-card">
				<strong>Load path</strong>
				<ChoiceButtons
					label="Path package key"
					options={pathChoices}
					selected={entry.key}
					disabled={disabled || entries.length > 1}
					onchoose={(alias) => {
						if (alias !== entry.key) onChange?.(editLoadPath(config, entry, alias));
					}}
				/>
				{#if entries.length > 1}<p class="package-config-hint">
						Multiple path entries. Edit them in Package JSON to preserve both keys.
					</p>
				{:else if typeof entry.value === 'string'}
					<div class="load-path">
						<div>
							<SearchPicker
								compact
								title="Load paths"
								trigger="Choose load path"
								items={loadPaths}
								selected={entry.value}
								disabled={disabled || !loadPaths.length}
								onchoose={(item) => onChange?.(editLoadPath(config, entry, entry.key, item.value))}
							/>
							<input
								aria-label={entry.key}
								value={entry.value}
								{disabled}
								placeholder="Folder or $VARIABLE"
								oninput={(e) =>
									onChange?.(editLoadPath(config, entry, entry.key, e.currentTarget.value))}
							/>
						</div>
					</div>
				{:else}<p>Edit conditional paths and arrays in Package JSON.</p>{/if}
			</section>
		{:else if pathGroupVisible}
			<section
				class={[
					'package-config-card package-config-path-card',
					{ 'hpm-controller-highlight': highlightedControllerId === 'plugin-destination' }
				]}
				tabindex="-1"
				id={dependencyId + '-panel-path'}
				aria-labelledby="package-path-control-title"
			>
				<div class="package-config-card-heading">
					<div>
						<h3 id="package-path-control-title">
							<code>Path</code>
							<span>Plugin destination</span>
						</h3>
						<p>Git will clone or update the remote source at this exact folder.</p>
					</div>
					<span class="package-config-status">Configured</span>
				</div>
				<div class="package-config-path-alias">
					<span>Package key</span>
					<div class="package-config-path-alias-control">
						{#if livePathValidationState === 'validating'}
							<span
								class="package-config-path-validation"
								role="status"
								aria-label="Checking path"
								aria-live="polite"
								title="Checking path"
							>
								<LoaderCircle
									class="package-config-path-validation-spinner"
									size={14}
									strokeWidth={2}
									aria-hidden="true"
								/>
							</span>
						{/if}
						<select
							aria-label="Path package key"
							value={pathAlias}
							{disabled}
							onchange={(event) =>
								onPathAliasChange?.(
									(event.currentTarget as HTMLSelectElement).value as 'hpath' | 'HOUDINI_PATH'
								)}
						>
							<option value="hpath">hpath</option>
							<option value="HOUDINI_PATH">HOUDINI_PATH</option>
						</select>
						{#if pathAlias === 'HOUDINI_PATH' && !hasConfigValue('env')}
							<button
								type="button"
								class="package-config-path-env-warning"
								aria-label="Enable Env for HOUDINI_PATH"
								title="Enable Env control for HOUDINI_PATH"
								data-tooltip="Enable the Env control"
								{disabled}
								onclick={enableEnvForHoudiniPath}
							>
								<TriangleAlert size={14} strokeWidth={1.9} aria-hidden="true" />
							</button>
						{/if}
					</div>
				</div>
				<div class="package-config-path-options">
					{#each remoteSourceOptions as sourcePath (sourcePath)}
						<div class="package-config-path-option-row">
							<label class="package-config-path-option">
								<input
									type="radio"
									name="package-config-destination"
									checked={destinationChoice === sourcePath}
									{disabled}
									onchange={() => onDestinationChange?.(sourcePath)}
								/>
								<span>
									<strong
										title={sourcePath === hpmPluginDestination
											? 'HPM versioned plugin root'
											: undefined}
										>{sourcePath === hpmPluginDestination ? 'HPM' : 'Discovered source'}</strong
									>
									<small>{sourcePath}</small>
								</span>
							</label>
							{#if sourcePath === hpmPluginDestination && onOpenHpmPluginFolder}
								<div class="package-config-hpm-folder-actions">
									{#if hpmPluginFolderExists === false}
										<span
											class="package-config-hpm-folder-warning"
											role="img"
											aria-label={`HPM plugin folder does not exist: ${hpmPluginDestination}. The next existing folder, ${hpmPluginParentPath || hpmPluginDestination}, will open instead.`}
											title={`Location does not exist: ${hpmPluginDestination}. The next existing folder, ${hpmPluginParentPath || hpmPluginDestination}, will open instead.`}
										>
											<TriangleAlert size={14} strokeWidth={1.9} aria-hidden="true" />
										</span>
									{/if}
									<button
										type="button"
										class="package-config-icon-button"
										title={hpmPluginFolderExists === false
											? `Location does not exist: ${hpmPluginDestination}. Open ${hpmPluginParentPath || hpmPluginDestination} instead`
											: 'Open HPM plugin folder'}
										aria-label="Open HPM plugin folder"
										disabled={disabled || hpmFolderActionState === 'working'}
										onclick={onOpenHpmPluginFolder}
									>
										<FolderOpen size={14} strokeWidth={1.9} aria-hidden="true" />
									</button>
								</div>
							{/if}
						</div>
						{#if sourcePath === hpmPluginDestination && hpmFolderActionMessage}
							<p
								class={[
									'package-config-path-message',
									{ 'is-error': hpmFolderActionState === 'error' }
								]}
								role={hpmFolderActionState === 'error' ? 'alert' : 'status'}
							>
								{hpmFolderActionMessage}
							</p>
						{/if}
					{/each}
					{#if existingPluginPathOptions.length}
						<label class="package-config-path-option package-config-existing-option">
							<input
								type="radio"
								name="package-config-destination"
								checked={destinationChoice !== 'custom' &&
									!remoteSourceOptions.includes(destinationChoice) &&
									existingPluginPathOptions.includes(destinationChoice)}
								{disabled}
								onchange={() =>
									onDestinationChange?.(
										existingPluginPathOptions.includes(destinationChoice)
											? destinationChoice
											: existingPluginPathOptions[0]
									)}
							/>
							<span>
								<strong>Existing config path</strong>
								<select
									aria-label="Existing plugin config path"
									value={existingPluginPathOptions.includes(destinationChoice)
										? destinationChoice
										: existingPluginPathOptions[0]}
									{disabled}
									onchange={(event) =>
										onDestinationChange?.((event.currentTarget as HTMLSelectElement).value)}
								>
									{#each existingPluginPathOptions as existingPath (existingPath)}
										<option value={existingPath}>{existingPath}</option>
									{/each}
								</select>
							</span>
						</label>
					{/if}
					<label class="package-config-path-option package-config-custom-option">
						<input
							type="radio"
							name="package-config-destination"
							checked={destinationChoice === 'custom'}
							{disabled}
							onchange={() => onDestinationChange?.('custom')}
						/>
						<span>
							<strong>Parsed from config</strong>
							<div class="package-config-path-custom-control">
								<input
									type="text"
									aria-label="Custom plugin destination"
									value={customDestination}
									readonly={destinationChoice !== 'custom'}
									{disabled}
									onclick={() => onActivateCustomDestination?.()}
									onfocus={() => onActivateCustomDestination?.()}
									oninput={(event) =>
										onCustomDestinationChange?.((event.currentTarget as HTMLInputElement).value)}
								/>
								{#if livePathValidationState === 'validating'}
									<span
										class="package-config-path-custom-validation"
										role="status"
										aria-label="Checking custom plugin destination"
										aria-live="polite"
										title="Checking custom plugin destination"
									>
										<LoaderCircle
											class="package-config-path-validation-spinner"
											size={16}
											strokeWidth={2.6}
											aria-hidden="true"
										/>
									</span>
								{:else}
									<span class="package-config-path-custom-validation-spacer" aria-hidden="true"
									></span>
								{/if}
								<button
									type="button"
									class="package-config-icon-button"
									title="Reset custom destination"
									aria-label="Reset custom destination"
									disabled={disabled || !customDestinationChanged}
									onclick={onResetCustomDestination}
								>
									<RotateCcw size={13} strokeWidth={1.9} aria-hidden="true" />
								</button>
							</div>
						</span>
					</label>
				</div>
			</section>
		{/if}
		{#each controls as control (control.key)}
			{@const currentValue = config[control.key]}
			{@const present = hasConfigValue(control.key)}
			{#if present}
				<section
					class={[
						'package-config-card',
						{
							'is-boolean-card':
								!(standalone && control.key === 'enable') &&
								control.kind === 'boolean' &&
								typeof currentValue === 'boolean',
							'hpm-controller-highlight':
								highlightedControllerId === `package-control-${control.key}` ||
								(control.kind === 'environment' && highlightedControllerId === 'package-env')
						}
					]}
					tabindex="-1"
					id={dependencyId + '-panel-' + control.key}
					aria-labelledby={`${control.key}-control-title`}
					onpointerdown={(event) =>
						control.kind === 'boolean' && !(standalone && control.key === 'enable')
							? toggleBooleanCard(control, currentValue, event)
							: undefined}
				>
					<div class="package-config-card-heading">
						<div>
							<h3 id={`${control.key}-control-title`}>
								<code>{control.key}</code>
								<span>{control.label}</span>
							</h3>
							<p>{control.description}</p>
						</div>
						{#if present}
							{#if control.kind === 'environment'}
								<div class="package-config-environment-history">
									<button
										type="button"
										class="package-config-icon-button"
										aria-label="Undo environment changes"
										title="Undo environment changes"
										disabled={disabled || environmentHistoryPast.length === 0}
										onclick={undoEnvironmentChange}
									>
										<Undo2 size={14} strokeWidth={1.9} aria-hidden="true" />
									</button>
									<button
										type="button"
										class="package-config-icon-button"
										aria-label="Redo environment changes"
										title="Redo environment changes"
										disabled={disabled || environmentHistoryFuture.length === 0}
										onclick={redoEnvironmentChange}
									>
										<Redo2 size={14} strokeWidth={1.9} aria-hidden="true" />
									</button>
								</div>
							{:else}
								<span class="package-config-status">Configured</span>
							{/if}
						{/if}
					</div>

					{#if present && control.kind === 'boolean'}
						<div class="package-config-control-body">
							{#if standalone && control.key === 'enable'}
								<EnableControl
									value={currentValue}
									{versions}
									{disabled}
									onchange={(value) => commitConfigValue('enable', value)}
								/>
							{:else if typeof currentValue === 'boolean'}
								<CheckboxToggle
									checked={currentValue}
									ariaLabel={control.label}
									{disabled}
									onChange={(checked) => commitConfigValue(control.key, checked)}
								/>
							{:else if typeof currentValue === 'string'}
								<label class="package-config-field">
									<span>Expression or value</span>
									<input
										type="text"
										value={currentValue}
										{disabled}
										oninput={(event) =>
											commitConfigValue(
												control.key,
												(event.currentTarget as HTMLInputElement).value
											)}
									/>
								</label>
							{:else}
								<label class="package-config-field">
									<span>Conditional JSON value</span>
									<textarea
										rows="3"
										value={jsonDraftText(control.key, currentValue)}
										{disabled}
										aria-invalid={Boolean(jsonDraftError(control.key, currentValue))}
										aria-describedby={jsonDraftError(control.key, currentValue)
											? jsonErrorId(control.key)
											: undefined}
										oninput={(event) =>
											editJsonValue(
												control.key,
												currentValue,
												(event.currentTarget as HTMLTextAreaElement).value,
												(value) => commitConfigValue(control.key, value)
											)}></textarea>
								</label>
								{#if jsonDraftError(control.key, currentValue)}
									<p id={jsonErrorId(control.key)} class="package-config-error" aria-live="polite">
										{jsonDraftError(control.key, currentValue)}
									</p>
								{/if}
							{/if}
						</div>
					{:else if present && control.kind === 'integer'}
						<div class="package-config-control-body">
							{#if typeof currentValue === 'number' && Number.isInteger(currentValue)}
								<label class="package-config-field">
									<span>Integer value</span>
									<input
										type="number"
										step="1"
										value={currentValue}
										{disabled}
										oninput={(event) =>
											updateInteger(control.key, (event.currentTarget as HTMLInputElement).value)}
									/>
								</label>
							{:else}
								<label class="package-config-field">
									<span>Advanced JSON value</span>
									<textarea
										rows="3"
										value={jsonDraftText(control.key, currentValue)}
										{disabled}
										aria-invalid={Boolean(jsonDraftError(control.key, currentValue))}
										aria-describedby={jsonDraftError(control.key, currentValue)
											? jsonErrorId(control.key)
											: undefined}
										oninput={(event) =>
											editJsonValue(
												control.key,
												currentValue,
												(event.currentTarget as HTMLTextAreaElement).value,
												(value) => commitConfigValue(control.key, value)
											)}></textarea>
								</label>
								{#if jsonDraftError(control.key, currentValue)}
									<p id={jsonErrorId(control.key)} class="package-config-error" aria-live="polite">
										{jsonDraftError(control.key, currentValue)}
									</p>
								{/if}
							{/if}
						</div>
					{:else if present && control.kind === 'list'}
						{@const dependency = control.key === 'requires' || control.key === 'recommends'}
						{@const item = singleDependency(currentValue)}
						<div class="package-config-control-body">
							{#if dependency && standalone && item !== undefined}
								{@const condition = isObject(currentValue) ? Object.keys(currentValue)[0] : ''}
								{@const setName = (name: string) =>
									commitConfigValue(
										control.key,
										condition ? { [condition]: name } : Array.isArray(currentValue) ? [name] : name
									)}
								<label class="package-config-field"
									><span>Package name</span><input
										list={dependencyId}
										value={item}
										placeholder="Filename without .json"
										{disabled}
										oninput={(e) => setName(e.currentTarget.value)}
									/></label
								>
								{#if packageNames.length}
									<SearchPicker
										title="Installed packages"
										trigger="Choose package"
										items={packageNames.map((name) => ({
											label: name,
											value: name,
											group: 'Package',
											detail: name + '.json'
										}))}
										selected={item}
										{disabled}
										onchoose={(choice) => setName(choice.value)}
									/>
								{/if}
								{#if condition}
									<code class="rule">{condition}</code>
									<button
										type="button"
										class="package-config-button"
										{disabled}
										onclick={() => commitConfigValue(control.key, item)}>Remove condition</button
									>
								{:else}
									<button
										type="button"
										class="package-config-button"
										disabled={disabled || !item.trim()}
										onclick={() => addListItem(control.key)}>Add another package</button
									>
								{/if}
								<p class="package-config-hint">
									Limit when this dependency applies. The package name stays separate from the
									Houdini version.
								</p>
								{#if control.key === 'recommends'}
									<details open>
										<summary>Recommendation condition</summary>
										<HoudiniCondition
											{versions}
											disabled={disabled || !item.trim()}
											expression={condition}
											live
											onapply={(expr) =>
												commitConfigValue(control.key, expr ? { [expr]: item } : item)}
										/>
									</details>
								{:else}<HoudiniCondition
										{versions}
										{disabled}
										ready={!!item.trim()}
										action={'Set ' + control.key + ' condition'}
										onapply={(expr) => commitConfigValue(control.key, { [expr]: item.trim() })}
									/>{/if}
							{:else if isSimpleStringListValue(currentValue)}
								{#if dependency && standalone}<p class="package-config-hint">
										A list applies to all builds. Use one package to set a condition.
									</p>{/if}
								{@const values = listValues(currentValue)}
								<div class="package-config-list-editor">
									{#if values.length}
										<div class="package-config-list-rows">
											{#each values as value, index (listRowKey(control.key, index))}
												<div class="package-config-list-row">
													<label class="package-config-field">
														<span>Value {index + 1}</span>
														<input
															list={dependency && packageNames.length ? dependencyId : undefined}
															type="text"
															{value}
															{disabled}
															oninput={(event) =>
																updateListItem(
																	control.key,
																	index,
																	(event.currentTarget as HTMLInputElement).value
																)}
														/>
													</label>
													<button
														type="button"
														class="package-config-icon-button"
														aria-label={`Remove ${control.label} value ${index + 1}`}
														title="Remove value"
														{disabled}
														onclick={() => removeListItem(control.key, index)}
													>
														<Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
													</button>
												</div>
											{/each}
										</div>
									{:else}
										<p class="package-config-empty-row">No values configured.</p>
									{/if}
									<div class="package-config-list-actions">
										<button
											type="button"
											class="package-config-button"
											{disabled}
											onclick={() => addListItem(control.key)}
										>
											<Plus size={14} strokeWidth={2} aria-hidden="true" />
											<span>Add value</span>
										</button>
										{#if typeof currentValue === 'string'}
											<span class="package-config-hint"
												>The current scalar stays a string until another value is added.</span
											>
										{/if}
									</div>
								</div>
							{:else}
								<label class="package-config-field">
									<span>Advanced JSON value</span>
									<textarea
										rows="3"
										value={jsonDraftText(control.key, currentValue)}
										{disabled}
										aria-invalid={Boolean(jsonDraftError(control.key, currentValue))}
										aria-describedby={jsonDraftError(control.key, currentValue)
											? jsonErrorId(control.key)
											: undefined}
										oninput={(event) =>
											editJsonValue(
												control.key,
												currentValue,
												(event.currentTarget as HTMLTextAreaElement).value,
												(value) => commitConfigValue(control.key, value)
											)}></textarea>
								</label>
								{#if jsonDraftError(control.key, currentValue)}
									<p id={jsonErrorId(control.key)} class="package-config-error" aria-live="polite">
										{jsonDraftError(control.key, currentValue)}
									</p>
								{/if}
							{/if}
						</div>
					{:else if present}
						<div class="package-config-control-body">
							{#if Array.isArray(currentValue) || isRecord(currentValue)}
								<div class="package-config-environment-editor">
									{#if environmentRows.length}
										<div class="package-config-environment-table-scroll">
											<table
												class="package-config-environment-table"
												aria-label="Environment variables"
											>
												<thead>
													<tr>
														<th scope="col">Variable</th>
														<th scope="col">Value</th>
														<th scope="col">Actions</th>
													</tr>
												</thead>
												<tbody>
													{#each environmentRows as row (row.id)}
														{#if row.kind === 'variable'}
															<tr>
																<td>
																	<label
																		class="package-config-field package-config-environment-name"
																	>
																		<span>Variable name</span>
																		<input
																			type="text"
																			value={row.name}
																			{disabled}
																			oninput={(event) =>
																				updateEnvironmentVariable(
																					row,
																					'name',
																					(event.currentTarget as HTMLInputElement).value
																				)}
																		/>
																	</label>
																</td>
																<td>
																	{#if typeof row.value === 'string'}
																		<label
																			class="package-config-field package-config-environment-value"
																		>
																			<span>Value</span>
																			<input
																				type="text"
																				value={row.value}
																				{disabled}
																				oninput={(event) =>
																					updateEnvironmentVariable(
																						row,
																						'value',
																						(event.currentTarget as HTMLInputElement).value
																					)}
																			/>
																		</label>
																	{:else if typeof row.value === 'number'}
																		<label
																			class="package-config-field package-config-environment-value"
																		>
																			<span>Value</span>
																			<input
																				type="number"
																				step="any"
																				value={row.value}
																				{disabled}
																				oninput={(event) =>
																					updateEnvironmentNumber(
																						row,
																						(event.currentTarget as HTMLInputElement).value
																					)}
																			/>
																		</label>
																	{:else if typeof row.value === 'boolean'}
																		<label
																			class="package-config-checkbox package-config-environment-value"
																		>
																			<input
																				type="checkbox"
																				checked={row.value}
																				{disabled}
																				onchange={(event) =>
																					updateEnvironmentVariable(
																						row,
																						'value',
																						(event.currentTarget as HTMLInputElement).checked
																					)}
																			/>
																			<span>Boolean value</span>
																		</label>
																	{:else}
																		<label
																			class="package-config-field package-config-environment-value"
																		>
																			<span>Advanced JSON value</span>
																			<textarea
																				rows="3"
																				value={jsonDraftText(environmentDraftId(row.id), row.value)}
																				{disabled}
																				aria-invalid={Boolean(
																					jsonDraftError(environmentDraftId(row.id), row.value)
																				)}
																				aria-describedby={jsonDraftError(
																					environmentDraftId(row.id),
																					row.value
																				)
																					? jsonErrorId(environmentDraftId(row.id))
																					: undefined}
																				oninput={(event) =>
																					editJsonValue(
																						environmentDraftId(row.id),
																						row.value,
																						(event.currentTarget as HTMLTextAreaElement).value,
																						(value) => updateEnvironmentAdvanced(row, value)
																					)}></textarea>
																		</label>
																		{#if jsonDraftError(environmentDraftId(row.id), row.value)}
																			<p
																				id={jsonErrorId(environmentDraftId(row.id))}
																				class="package-config-error"
																				aria-live="polite"
																			>
																				{jsonDraftError(environmentDraftId(row.id), row.value)}
																			</p>
																		{/if}
																	{/if}
																</td>
																<td class="package-config-environment-action-cell">
																	<button
																		type="button"
																		class="package-config-icon-button"
																		aria-label={`Remove environment variable ${row.name}`}
																		title="Remove variable"
																		{disabled}
																		onclick={() => removeEnvironmentRow(row)}
																	>
																		<Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
																	</button>
																</td>
															</tr>
														{:else}
															<tr>
																<th scope="row">Advanced entry</th>
																<td>
																	<label
																		class="package-config-field package-config-environment-value"
																	>
																		<span>Advanced environment entry</span>
																		<textarea
																			rows="3"
																			value={jsonDraftText(environmentDraftId(row.id), row.value)}
																			{disabled}
																			aria-invalid={Boolean(
																				jsonDraftError(environmentDraftId(row.id), row.value)
																			)}
																			aria-describedby={jsonDraftError(
																				environmentDraftId(row.id),
																				row.value
																			)
																				? jsonErrorId(environmentDraftId(row.id))
																				: undefined}
																			oninput={(event) =>
																				editJsonValue(
																					environmentDraftId(row.id),
																					row.value,
																					(event.currentTarget as HTMLTextAreaElement).value,
																					(value) => updateEnvironmentAdvanced(row, value)
																				)}></textarea>
																	</label>
																	{#if jsonDraftError(environmentDraftId(row.id), row.value)}
																		<p
																			id={jsonErrorId(environmentDraftId(row.id))}
																			class="package-config-error"
																			aria-live="polite"
																		>
																			{jsonDraftError(environmentDraftId(row.id), row.value)}
																		</p>
																	{/if}
																</td>
																<td class="package-config-environment-action-cell">
																	<button
																		type="button"
																		class="package-config-icon-button"
																		aria-label="Remove advanced environment entry"
																		title="Remove entry"
																		{disabled}
																		onclick={() => removeEnvironmentRow(row)}
																	>
																		<Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
																	</button>
																</td>
															</tr>
														{/if}
													{/each}
												</tbody>
											</table>
										</div>
									{:else}
										<p class="package-config-empty-row">No environment variables configured.</p>
									{/if}
									<div class="package-config-environment-actions">
										<button
											type="button"
											class="package-config-button"
											{disabled}
											onclick={addEnvironmentRow}
										>
											<Plus size={14} strokeWidth={2} aria-hidden="true" />
											<span>Add variable</span>
										</button>
									</div>
								</div>
							{:else}
								<label class="package-config-field">
									<span>Advanced environment JSON</span>
									<textarea
										rows="3"
										value={jsonDraftText(control.key, currentValue)}
										{disabled}
										aria-invalid={Boolean(jsonDraftError(control.key, currentValue))}
										aria-describedby={jsonDraftError(control.key, currentValue)
											? jsonErrorId(control.key)
											: undefined}
										oninput={(event) =>
											editJsonValue(
												control.key,
												currentValue,
												(event.currentTarget as HTMLTextAreaElement).value,
												(value) => commitConfigValue(control.key, value)
											)}></textarea>
								</label>
								{#if jsonDraftError(control.key, currentValue)}
									<p id={jsonErrorId(control.key)} class="package-config-error" aria-live="polite">
										{jsonDraftError(control.key, currentValue)}
									</p>
								{/if}
							{/if}
						</div>
					{/if}
				</section>
			{/if}
		{/each}
	</div>

	{#if preservedEntries.length}
		<section class="package-config-preserved" aria-labelledby="package-preserved-title">
			<div>
				<strong id="package-preserved-title">Preserved keys</strong>
				<p>
					These top-level keys are unchanged by this control panel. Manual JSON mode is required to
					edit them.
				</p>
			</div>
			<div class="package-config-preserved-list">
				{#each preservedEntries as [key, value] (key)}
					<div class="package-config-preserved-row">
						<div>
							<code>{key}</code>
							<span class="package-config-preserved-kind">
								{(knownPackageConfigKeys as readonly string[]).includes(key)
									? 'Known metadata'
									: 'Unknown key'}
							</span>
						</div>
						<code class="package-config-preserved-value">{displayValue(value)}</code>
					</div>
				{/each}
			</div>
		</section>
	{/if}
</div>

<style>
	.load-path {
		display: grid;
		gap: 5px;
		font-size: 0.78rem;
	}
	.load-path > div {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.load-path input {
		flex: 1;
		min-width: 0;
		height: 34px;
		padding: 0 8px;
		background: var(--surface-raised);
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		font-family: monospace;
		color: var(--text);
	}
	.load-path input:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}

	.rule {
		overflow-wrap: anywhere;
	}
	.package-config-controls {
		display: grid;
		min-width: 0;
		gap: 10px;
		color: var(--text-muted);
	}

	.package-config-preserved {
		display: grid;
		gap: 8px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(0, 0, 0, 0.1);
	}

	.package-config-preserved strong {
		color: var(--text-dim);
		font-size: 12px;
	}

	.package-config-preserved p {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.package-config-keyword-bank {
		display: grid;
		gap: 8px;
	}

	.package-config-keyword-bank > strong {
		color: var(--text-dim);
		font-size: 12px;
	}

	.package-config-keyword-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(155px, 1fr));
		gap: 6px;
	}

	.keyword-pair {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 28px;
		gap: 2px;
	}
	.jump {
		display: grid;
		place-items: center;
		border-radius: 4px;
		border: 1px solid var(--line);
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}
	.jump:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.jump:hover:not(:disabled),
	.jump:focus-visible {
		border-color: var(--accent-orange);
		color: var(--accent-orange);
	}
	.jump:active:not(:disabled) {
		background: var(--hpm-hover-bg-strong);
	}
	.jump:focus-visible {
		outline: 2px solid var(--accent-orange);
	}
	summary {
		cursor: pointer;
	}
	.package-config-keyword {
		min-width: 0;
		padding: 7px 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.12);
		color: var(--text-dim);
		font: inherit;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}

	.modified {
		display: inline-block;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--accent-orange);
		margin-right: 5px;
		vertical-align: middle;
	}
	.package-config-keyword:hover:not(:disabled),
	.package-config-keyword:focus-visible {
		border-color: rgba(57, 155, 130, 0.65);
		background: rgba(57, 155, 130, 0.1);
		color: var(--text);
		outline: none;
	}

	.package-config-keyword.is-active {
		border-color: rgba(57, 155, 130, 0.55);
		background: rgba(57, 155, 130, 0.12);
		color: var(--text);
	}

	.package-config-keyword:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.package-config-preserved code,
	.package-config-card code {
		color: #f0c875;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 0.95em;
	}

	.package-config-preserved-list {
		display: grid;
		gap: 5px;
	}

	.package-config-preserved-row {
		display: grid;
		grid-template-columns: minmax(120px, 0.35fr) minmax(0, 1fr);
		gap: 10px;
		align-items: baseline;
		padding: 6px 8px;
		border: 1px solid rgba(211, 155, 56, 0.18);
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.12);
		font-size: 12px;
	}

	.package-config-preserved-value {
		min-width: 0;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
		overflow-wrap: anywhere;
	}

	.package-config-card-list {
		display: grid;
		min-width: 0;
		gap: 10px;
	}

	.package-config-card {
		display: grid;
		min-width: 0;
		gap: 10px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(0, 0, 0, 0.12);
	}

	.package-config-card.is-boolean-card {
		grid-template-columns: 30px minmax(0, 1fr);
		column-gap: 12px;
		cursor: pointer;
	}

	.package-config-card.is-boolean-card .package-config-card-heading,
	.package-config-card.is-boolean-card .package-config-control-body {
		grid-column: 2;
	}

	.package-config-card.is-boolean-card .package-config-control-body {
		display: contents;
	}

	.package-config-card.is-boolean-card:hover,
	.package-config-card.is-boolean-card:focus-visible {
		border-color: rgba(57, 155, 130, 0.55);
		background: rgba(57, 155, 130, 0.07);
		outline: none;
	}

	.package-config-card-heading {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	.package-config-card-heading h3 {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 7px;
		margin: 0;
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
	}

	.package-config-card-heading h3 span {
		color: var(--text-dim);
	}

	.package-config-card-heading p {
		max-width: 680px;
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.package-config-path-card {
		border-color: rgba(57, 155, 130, 0.48);
		background:
			linear-gradient(135deg, rgba(57, 155, 130, 0.08), transparent 55%), rgba(0, 0, 0, 0.16);
		box-shadow: inset 3px 0 rgba(57, 155, 130, 0.35);
	}

	.package-config-path-alias {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 7px 8px;
		border: 1px solid rgba(57, 155, 130, 0.22);
		border-radius: 4px;
		background: rgba(57, 155, 130, 0.05);
		color: var(--text-muted);
		font-size: 11px;
	}

	.package-config-path-alias select {
		min-width: 132px;
		height: 30px;
		padding: 4px 7px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font: inherit;
	}

	.package-config-path-alias-control {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.package-config-path-validation {
		display: inline-flex;
		width: 28px;
		height: 28px;
		align-items: center;
		justify-content: center;
		color: #55b79d;
	}

	.package-config-path-custom-validation,
	.package-config-path-custom-validation-spacer {
		display: inline-grid;
		width: 28px;
		height: 28px;
		place-items: center;
	}

	.package-config-path-custom-validation {
		border: 0;
		border-radius: 0;
		background: transparent;
		color: #55b79d;
		box-shadow: none;
	}

	:global(.package-config-path-validation-spinner) {
		animation: package-config-path-validation-spin 0.8s linear infinite;
	}

	@keyframes package-config-path-validation-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.package-config-path-env-warning {
		display: inline-flex;
		width: 28px;
		height: 28px;
		align-items: center;
		justify-content: center;
		justify-self: end;
		padding: 0;
		border: 1px solid rgba(240, 138, 36, 0.38);
		border-radius: 4px;
		background: rgba(240, 138, 36, 0.08);
		color: #f08a24;
		cursor: pointer;
	}

	.package-config-path-env-warning:hover,
	.package-config-path-env-warning:focus-visible {
		border-color: #f08a24;
		background: rgba(240, 138, 36, 0.16);
		outline: none;
	}

	.package-config-path-options {
		display: grid;
		gap: 6px;
		padding: 8px;
		border: 1px solid rgba(57, 155, 130, 0.22);
		border-radius: 5px;
		background: rgba(0, 0, 0, 0.12);
	}

	.package-config-path-option-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 56px;
		align-items: center;
		gap: 6px;
	}

	.package-config-path-option {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr);
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 7px 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.02);
		cursor: pointer;
	}

	.package-config-path-option:has(input:checked) {
		border-color: rgba(57, 155, 130, 0.55);
		background: rgba(57, 155, 130, 0.12);
	}

	.package-config-path-option input {
		accent-color: #399b82;
	}

	.package-config-path-option > span {
		display: grid;
		min-width: 0;
		gap: 2px;
	}

	.package-config-path-option small {
		min-width: 0;
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
		overflow-wrap: anywhere;
	}

	.package-config-custom-option {
		align-items: start;
	}

	.package-config-existing-option {
		align-items: start;
	}

	.package-config-existing-option select {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		height: 30px;
		margin-top: 4px;
		padding: 5px 7px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
	}

	.package-config-path-custom-control {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 28px 28px;
		gap: 6px;
		align-items: center;
		margin-top: 4px;
	}

	.package-config-path-custom-control > input {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		height: 30px;
		padding: 5px 7px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
	}

	.package-config-path-message {
		margin: 0;
		color: var(--text-muted);
		font-size: 11px;
	}

	.package-config-path-message.is-error {
		color: #ff9e8d;
	}

	.package-config-status,
	.package-config-preserved-kind {
		flex: 0 0 auto;
		padding: 3px 6px;
		border: 1px solid rgba(57, 155, 130, 0.38);
		border-radius: 4px;
		background: rgba(57, 155, 130, 0.08);
		color: #b8ded2;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.package-config-list-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.package-config-empty-row {
		color: var(--text-muted);
		font-size: 12px;
	}

	.package-config-empty-row {
		margin: 0;
		padding: 8px;
		border: 1px dashed rgba(255, 255, 255, 0.12);
		border-radius: 4px;
	}

	.package-config-button,
	.package-config-icon-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border: 1px solid rgba(57, 155, 130, 0.45);
		border-radius: 4px;
		background: rgba(57, 155, 130, 0.1);
		color: #b8ded2;
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}

	.package-config-button {
		padding: 6px 9px;
	}

	.package-config-icon-button {
		width: 32px;
		height: 32px;
		flex: 0 0 auto;
		padding: 0;
		border-color: rgba(223, 109, 88, 0.4);
		background: rgba(223, 109, 88, 0.08);
		color: #ffb09f;
	}

	.package-config-hpm-folder-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 2px;
	}

	.package-config-hpm-folder-warning {
		display: inline-flex;
		width: 18px;
		height: 32px;
		align-items: center;
		justify-content: center;
		color: #f08a24;
	}

	.package-config-button:hover:not(:disabled),
	.package-config-button:focus-visible {
		border-color: #399b82;
		background: rgba(57, 155, 130, 0.18);
	}

	.package-config-icon-button:hover:not(:disabled),
	.package-config-icon-button:focus-visible {
		border-color: #df6d58;
		background: rgba(223, 109, 88, 0.16);
	}

	.package-config-button:focus-visible,
	.package-config-icon-button:focus-visible,
	.package-config-field input:focus-visible,
	.package-config-field textarea:focus-visible {
		outline: 2px solid rgba(57, 155, 130, 0.28);
		outline-offset: 1px;
	}

	.package-config-button:disabled,
	.package-config-icon-button:disabled,
	.package-config-field input:disabled,
	.package-config-field textarea:disabled,
	.package-config-checkbox input:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.package-config-control-body,
	.package-config-list-editor,
	.package-config-environment-editor {
		display: grid;
		min-width: 0;
		gap: 8px;
	}

	.package-config-field {
		display: grid;
		min-width: 0;
		gap: 5px;
	}

	.package-config-field > span,
	.package-config-checkbox span {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 11px;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.package-config-field input,
	.package-config-field textarea {
		box-sizing: border-box;
		min-width: 0;
		width: 100%;
		padding: 7px 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font: inherit;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
	}

	.package-config-field textarea {
		min-height: 74px;
		resize: vertical;
	}

	.package-config-checkbox {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		width: fit-content;
		min-height: 32px;
		box-sizing: border-box;
		padding: 8px 9px 8px 39px;
		border: 1px solid rgba(57, 155, 130, 0.25);
		border-radius: 4px;
		background: rgba(57, 155, 130, 0.06);
		cursor: pointer;
	}

	.package-config-card.is-boolean-card .package-config-checkbox {
		grid-column: 1;
		grid-row: 1 / span 2;
		align-self: stretch;
		width: 30px;
		min-height: 0;
		padding: 0;
		border: 0;
		background: transparent;
	}

	.package-config-checkbox input {
		position: absolute;
		inset: 0 auto 0 0;
		z-index: 1;
		width: 30px;
		height: 100%;
		margin: 0;
		cursor: pointer;
		opacity: 0;
	}

	.package-config-card.is-boolean-card .package-config-checkbox input {
		inset: 8px 0;
		width: 100%;
		height: auto;
	}

	.package-config-checkbox::before {
		position: absolute;
		top: 50%;
		left: 9px;
		width: 22px;
		height: 100%;
		box-sizing: border-box;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		background: rgba(8, 14, 16, 0.5);
		content: '';
		transform: translateY(-50%);
		transition:
			background 140ms ease,
			border-color 140ms ease;
	}

	.package-config-card.is-boolean-card .package-config-checkbox::before {
		top: 8px;
		bottom: 8px;
		left: 4px;
		width: 22px;
		height: auto;
		transform: none;
	}

	.package-config-checkbox::after {
		position: absolute;
		top: 50%;
		left: 20px;
		width: 6px;
		height: 11px;
		border: solid #f2fff9;
		border-width: 0 2px 2px 0;
		content: '';
		opacity: 0;
		transform: translate(-50%, -58%) rotate(45deg);
		transition: opacity 140ms ease;
	}

	.package-config-card.is-boolean-card .package-config-checkbox::after {
		left: 15px;
	}

	.package-config-checkbox:has(input:checked)::before {
		border-color: #3d9b7c;
		background: #2e8065;
	}

	.package-config-checkbox:has(input:checked)::after {
		opacity: 1;
	}

	.package-config-checkbox:has(input:focus-visible) {
		outline: 3px solid rgba(59, 155, 130, 0.26);
		outline-offset: 1px;
	}

	.package-config-list-rows {
		display: grid;
		min-width: 0;
		gap: 7px;
	}

	.package-config-list-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 32px;
		gap: 8px;
		align-items: end;
	}

	.package-config-hint {
		color: var(--text-muted);
		font-size: 11px;
		line-height: 1.4;
	}

	.package-config-environment-table-scroll {
		min-width: 0;
		overflow-x: auto;
		border: 1px solid rgba(255, 255, 255, 0.08);
		border-radius: 4px;
	}

	.package-config-environment-table {
		width: 100%;
		min-width: 280px;
		border-collapse: collapse;
		table-layout: fixed;
		color: var(--text-muted);
		font-size: 12px;
	}

	.package-config-environment-table th,
	.package-config-environment-table td {
		padding: 7px;
		border-bottom: 1px solid rgba(255, 255, 255, 0.07);
		text-align: left;
		vertical-align: middle;
	}

	.package-config-environment-table thead th {
		background: rgba(255, 255, 255, 0.035);
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		font-weight: 600;
		text-transform: uppercase;
	}

	.package-config-environment-table th:first-child {
		width: 30%;
	}

	.package-config-environment-table th:last-child {
		width: 58px;
	}

	.package-config-environment-table tbody tr:last-child > * {
		border-bottom: 0;
	}

	.package-config-environment-table tbody th[scope='row'] {
		color: var(--text-dim);
		font-weight: 500;
	}

	.package-config-environment-table .package-config-field {
		gap: 0;
	}

	.package-config-environment-table .package-config-field > span {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	.package-config-environment-action-cell {
		text-align: right !important;
	}

	.package-config-environment-action-cell .package-config-icon-button {
		width: 28px;
		height: 28px;
	}

	.package-config-environment-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
	}

	.package-config-environment-history {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.package-config-environment-value {
		min-width: 0;
	}

	.package-config-environment-value.package-config-checkbox {
		align-self: end;
		min-height: 32px;
		box-sizing: border-box;
	}

	.package-config-error {
		margin: 0;
		color: #ffb09f;
		font-size: 11px;
		line-height: 1.4;
	}

	.package-config-preserved-row > div {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 7px;
		min-width: 0;
	}

	.package-config-preserved-kind {
		padding: 2px 5px;
		border-color: rgba(211, 155, 56, 0.25);
		background: rgba(211, 155, 56, 0.06);
		color: var(--text-muted);
		font-size: 9px;
	}

	@media (max-width: 640px) {
		.package-config-card-heading {
			flex-direction: column;
		}

		.package-config-preserved-row {
			grid-template-columns: 1fr;
			gap: 4px;
		}
	}
</style>
