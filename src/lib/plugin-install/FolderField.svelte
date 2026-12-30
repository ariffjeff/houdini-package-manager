<script lang="ts">
	import { FolderOpen } from '@lucide/svelte';
	import { workspace } from '../houdini/workspace';
	let {
		label,
		value = $bindable(),
		locations = [],
		placeholder = ''
	}: {
		label: string;
		value: string;
		locations?: string[];
		placeholder?: string;
	} = $props();
	const id = $props.id();
	let pending = $state(false),
		error = $state('');
	async function browse() {
		pending = true;
		error = '';
		try {
			const { folder } = await workspace({
				action: 'choose-folder',
				initial: value || placeholder
			});
			if (folder) {
				value = folder;
			}
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			pending = false;
		}
	}
</script>

<div class="folder">
	<label for={id}>{label}</label>
	<div>
		<input {id} bind:value {placeholder} list={id + '-known'} /><button
			type="button"
			disabled={pending}
			onclick={browse}><FolderOpen size={16} />{pending ? 'Choosing…' : 'Browse…'}</button
		>
	</div>
	<datalist id={id + '-known'}
		>{#each [...new Set(locations)] as folder (folder)}<option value={folder}
			></option>{/each}</datalist
	>
	{#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
	.folder {
		display: grid;
		gap: 0.3rem;
		font-size: 0.84rem;
		color: var(--text-muted);
	}
	.folder > div {
		display: flex;
		gap: 0.5rem;
	}
	input,
	button {
		min-width: 0;
		background: var(--page);
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		padding: 0.5rem 0.65rem;
		color: var(--text);
	}
	input {
		flex: 1;
	}
	button {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		cursor: pointer;
		transition:
			background 140ms,
			border-color 140ms;
	}
	button:hover:not(:disabled) {
		border-color: var(--accent-orange);
		background: var(--hpm-hover-bg-strong);
	}
	button:active:not(:disabled) {
		filter: brightness(0.8);
	}
	button:disabled {
		cursor: default;
		opacity: 0.5;
	}
	:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: 2px;
	}
	p {
		color: var(--hpm-warning-text);
	}
</style>
