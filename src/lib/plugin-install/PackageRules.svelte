<script lang="ts">
	import SearchPicker, { type Choice } from './SearchPicker.svelte';
	import HoudiniCondition from '../houdini/HoudiniCondition.svelte';
	import { changeKey } from '../houdini/config-text';
	import { isObject, operationKeys } from '../houdini/package-evaluation';
	type Entry = {
		path: (string | number)[];
		label: string;
		value: string;
		condition?: string;
		options?: Record<string, unknown>;
	};
	let {
		config,
		text,
		versions,
		loadPaths,
		onchange
	}: {
		config: Record<string, unknown>;
		text: string;
		versions: string[];
		loadPaths: Choice[];
		onchange: (value: string) => void;
	} = $props();
	function entries() {
		const list: Entry[] = [];
		function visit(value: unknown, path: Entry['path'], label: string) {
			if (Array.isArray(value)) {
				value.forEach((v, i) => visit(v, [...path, i], label + ' [' + (i + 1) + ']'));
				return;
			}
			if (typeof value === 'string') {
				list.push({ path, label, value });
				return;
			}
			if (!isObject(value)) return;
			if (Array.isArray(value.value)) {
				visit(value.value, [...path, 'value'], label);
				return;
			}
			const keys = Object.keys(value).filter((k) => !operationKeys.has(k));
			const key = keys.length === 1 ? keys[0] : keys.length === 0 ? 'value' : '';
			if (!key || typeof value[key] !== 'string' || (key !== 'value' && 'value' in value)) return;
			list.push({
				path,
				label,
				value: value[key],
				condition: key === 'value' ? undefined : key,
				options: Object.fromEntries(Object.entries(value).filter(([k]) => k !== key))
			});
		}
		for (const key of ['path', 'hpath', 'HOUDINI_PATH', 'package_path'])
			visit(config[key], [key], key);
		if (Array.isArray(config.env))
			config.env.forEach((row, i) => {
				if (!isObject(row)) return;
				if (typeof row.var === 'string') visit(row.value, ['env', i, 'value'], row.var);
				else for (const [key, v] of Object.entries(row)) visit(v, ['env', i, key], key);
			});
		return list;
	}
	let list = $derived(entries());
	let selected = $state('');
	let entry = $derived(list.find((e) => JSON.stringify(e.path) === selected));
	function change(entry: Entry, expr: string) {
		const options = entry.options ?? {};
		const value = expr
			? { [expr]: entry.value, ...options }
			: Object.keys(options).length
				? { value: entry.value, ...options }
				: entry.value;
		onchange(changeKey(text, entry.path, value));
	}
</script>

<details>
	<summary>Version and platform rules</summary>
	<p>Limit an individual path or environment value. Use Enable for the whole package.</p>
	<label
		>Rule applies to
		<select bind:value={selected}>
			<option value="">Choose an entry</option>
			{#each list as row (JSON.stringify(row.path))}<option value={JSON.stringify(row.path)}
					>{row.label} · {row.value}</option
				>{/each}
		</select></label
	>
	{#if entry}
		{@const item = entry}
		<code>{item.value}</code>
		{#if loadPaths.length}
			<SearchPicker
				title="Entry folders"
				trigger="Choose entry folder"
				items={loadPaths}
				selected={item.value}
				onchoose={(choice) =>
					onchange(
						changeKey(
							text,
							item.options ? [...item.path, item.condition ?? 'value'] : item.path,
							choice.value
						)
					)}
			/>
		{/if}
		{#if item.condition}<p>Current condition</p>
			<code>{item.condition}</code>
			<button type="button" onclick={() => change(item, '')}>Make entry unconditional</button>{/if}
		<HoudiniCondition
			{versions}
			action={item.condition ? 'Replace entry condition' : 'Set entry condition'}
			onapply={(expr) => change(item, expr)}
		/>
	{/if}
</details>

<style>
	details {
		padding: 0.85rem;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--surface);
	}
	summary {
		cursor: pointer;
		font-weight: 600;
	}
	p,
	code,
	label {
		display: block;
		color: var(--text-muted);
		font-size: 0.82rem;
		margin: 0.6rem 0;
		overflow-wrap: anywhere;
	}
	code {
		max-height: 7rem;
		overflow: auto;
	}
	select,
	button {
		cursor: pointer;
		color: var(--text);
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		background: var(--page);
		padding: 0.45rem;
		margin: 0.35rem 0;
		max-width: 100%;
	}
	select {
		width: 100%;
	}
	button:hover:not(:disabled),
	select:hover:not(:disabled) {
		border-color: var(--accent-orange);
	}
	button:active:not(:disabled) {
		background: var(--hpm-hover-bg-strong);
	}
	:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
</style>
