<script module lang="ts">
	export type Choice = {
		value: string;
		label: string;
		detail: string;
		group: string;
		hash?: string;
	};
</script>

<script lang="ts">
	import { Search, FolderOpen, ChevronDown, X, Check } from '@lucide/svelte';
	import { tick, onMount } from 'svelte';
	let {
		title,
		trigger = title,
		items = [],
		selected = '',
		disabled = false,
		load,
		inline = false,
		manual = false,
		compact = false,
		onchoose
	}: {
		title: string;
		inline?: boolean;
		trigger?: string;
		items?: Choice[];
		selected?: string;
		disabled?: boolean;
		load?: () => Promise<Choice[]>;
		manual?: boolean;
		compact?: boolean;
		onchoose: (item: Choice) => void;
	} = $props();
	const id = $props.id();
	let dialog: HTMLDialogElement | undefined, input: HTMLInputElement;
	let search = $state(''),
		group = $state(''),
		loading = $state(false),
		error = $state('');
	let remote = $state<Choice[]>([]);
	let results = $derived(remote.length ? remote : items);
	let groups = $derived([...new Set(results.map((r) => r.group))]);
	let visible = $derived.by(() => {
		const tokens = search.trim().toLowerCase().split(/\s+/);
		return results.filter((r) => {
			if (group && r.group !== group) return false;
			const label = [r.label, r.value, r.detail, r.group, r.hash].join(' ').toLowerCase();
			return tokens.every((t) => label.includes(t));
		});
	});
	let opened = $state(false);
	let request = 0;
	onMount(() => {
		if (inline) void open();
	});
	async function open() {
		const key = ++request;
		opened = true;
		search = group = error = '';
		remote = [];
		loading = !!load;
		await tick();
		if (!inline) {
			dialog?.showModal();
			input.focus();
		}
		if (!load) return;
		try {
			const next = await load();
			if (key === request) remote = next;
		} catch (e) {
			if (key === request) error = e instanceof Error ? e.message : String(e);
		} finally {
			if (key === request) loading = false;
		}
	}
	function choose(choice: Choice) {
		dialog?.close();
		onchoose(choice);
	}
	function keydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && visible.length === 1) {
			event.preventDefault();
			choose(visible[0]);
		}
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			input.closest('section,dialog')?.querySelector<HTMLButtonElement>('.results button')?.focus();
		}
	}
</script>

{#snippet picker()}<header>
		<h2 {id}>{title}</h2>
		{#if !inline}<button type="button" aria-label="Close picker" onclick={() => dialog?.close()}
				><X size={18} /></button
			>
		{/if}
	</header>
	<label class="query"
		><Search size={17} /><input
			type="search"
			{@attach (node) => {
				input = node;
			}}
			bind:value={search}
			aria-label={'Search ' + title}
			placeholder={manual
				? 'Search versions or paste a ref'
				: 'Search files, builds, versions or folders'}
			onkeydown={keydown}
		/></label
	>
	{#if groups.length > 1}
		<div class="filters">
			<button type="button" aria-pressed={!group} onclick={() => (group = '')}>All</button>
			{#each groups as name (name)}
				<button type="button" aria-pressed={group === name} onclick={() => (group = name)}
					>{name}</button
				>
			{/each}
		</div>
	{/if}
	{#if error}<p class="warn" role="alert">{error}</p>{/if}
	<p role="status">
		{loading ? 'Fetching versions…' : visible.length + ' of ' + results.length + ' results'}
	</p>
	{#if opened}<div class="results">
			{#each visible as item (item.group + '|' + item.value)}
				<button type="button" aria-pressed={item.value === selected} onclick={() => choose(item)}>
					<span class="type">{item.group}</span><span
						><strong>{item.label}</strong><small>{item.detail}</small></span
					>
					{#if item.value === selected}<Check size={17} />{/if}
				</button>
			{:else}
				{#if !loading}<p>
						{manual
							? 'Enter a tag, branch or full commit hash.'
							: 'Try another search or clear the selected filter.'}
					</p>{/if}
			{/each}
		</div>
		{#if manual && search.trim() && !results.some((r) => r.value === search.trim())}
			<button
				class="manual"
				type="button"
				onclick={() =>
					choose({ label: search.trim(), value: search.trim(), group: 'Ref', detail: '' })}
				>Use “{search.trim()}” as a Git ref</button
			>
		{/if}
	{/if}
{/snippet}
{#if inline}<section class="inline" aria-labelledby={id}>{@render picker()}</section>{:else}<button
		class={['trigger', { compact }]}
		aria-label={compact ? trigger : undefined}
		title={compact ? trigger : undefined}
		type="button"
		aria-haspopup="dialog"
		{disabled}
		onclick={open}
		>{#if compact}<FolderOpen size={16} />{:else}<span>{trigger}</span><ChevronDown
				size={15}
			/>{/if}</button
	>
	<dialog
		closedby="any"
		class={{ versions: manual }}
		{@attach (node) => {
			dialog = node;
		}}
		aria-labelledby={id}
		onclose={() => {
			request++;
			opened = false;
		}}
	>
		{@render picker()}
	</dialog>{/if}

<style>
	.inline {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		min-width: 0;
		height: clamp(18rem, 38dvh, 26rem);
	}
	.inline .results {
		grid-auto-rows: max-content;
	}
	.inline .results button {
		grid-template-columns: minmax(0, 1fr) auto;
		padding: 0.45rem;
	}
	.inline .type {
		grid-column: 1/-1;
		font-size: 0.7rem;
	}
	.inline .filters button {
		padding: 0.25rem 0.4rem;
	}
	.inline small {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.inline .query {
		padding: 0.45rem;
	}
	.inline h2 {
		font-size: 0.92rem;
	}
	dialog {
		box-sizing: border-box;
		width: min(650px, 94vw);
		max-height: 82dvh;
		margin: auto;
		padding: 1.15rem;
		border: 1px solid var(--line-strong);
		border-radius: 14px;
		background: var(--page);
		color: var(--text);
		box-shadow: 0 24px 90px #0008;
	}
	dialog.versions {
		height: 82dvh;
	}
	dialog[open] {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.64);
	}
	header,
	.filters,
	.query,
	button {
		display: flex;
		align-items: center;
		gap: 0.55rem;
	}
	header,
	.trigger {
		justify-content: space-between;
	}
	h2 {
		font-size: 1.15rem;
		font-weight: 660;
	}
	.filters {
		flex-wrap: wrap;
		gap: 0.35rem;
	}
	.query {
		padding: 0.6rem 0.7rem;
		border: 1px solid var(--line-strong);
		border-radius: 7px;
		background: var(--surface);
		color: var(--text-muted);
	}
	.query:focus-within,
	button:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
	input {
		flex: 1;
		min-width: 0;
		outline: none;
		color: var(--text);
	}
	.results {
		overflow: auto;
		overscroll-behavior: contain;
		display: grid;
		gap: 0.35rem;
		min-height: 3rem;
		padding: 0.25rem;
	}
	button {
		background: var(--surface);
		border-radius: 6px;
		border: 1px solid var(--line);
		font-size: 0.83rem;
		text-align: left;
		max-width: 100%;
		color: var(--text);
		padding: 0.4rem 0.65rem;
		cursor: pointer;
		transition:
			background 140ms,
			border-color 140ms;
	}
	.trigger {
		min-height: 2.25rem;
		border-color: var(--line-strong);
		font-weight: 600;
	}
	.trigger.compact {
		display: flex;
		justify-content: center;
		align-items: center;
		padding: 0;
		inline-size: 34px;
		block-size: 34px;
		min-height: 0;
		flex: none;
	}
	.trigger span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.results button {
		width: 100%;
		padding: 0.72rem;
		display: grid;
		grid-template-columns: 4.4rem 1fr auto;
		overflow-wrap: anywhere;
	}
	.results button span {
		min-width: 0;
	}
	.manual {
		overflow-wrap: anywhere;
	}
	small,
	p,
	.type {
		display: block;
		color: var(--text-muted);
		font-size: 0.78rem;
	}
	.type {
		font-weight: 600;
	}
	.warn {
		color: var(--hpm-warning-text);
	}
	button:hover:not(:disabled) {
		border-color: var(--accent-orange);
		background: var(--hpm-hover-bg-strong);
	}
	button[aria-pressed='true'] {
		background: var(--accent-orange);
		color: var(--page);
		border-color: var(--accent-orange);
	}
	button[aria-pressed='true'] :is(small, .type) {
		color: inherit;
	}
	button[aria-pressed='true']:hover:not(:disabled) {
		background: color-mix(in srgb, var(--accent-orange), white 15%);
	}
	button:active:not(:disabled) {
		filter: brightness(0.83);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>
