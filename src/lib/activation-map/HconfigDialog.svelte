<script lang="ts">
	import { Check, Copy, RefreshCw, Settings, X } from '@lucide/svelte';

	import { hconfigReport } from './model';
	import type { HoudiniInstall } from './types';
	import { filterKeys, filterLabels, hconfigFilters } from '../settings/hconfig-settings.svelte';
	let {
		installs,
		installLabel,
		rawOutput,
		expandedOutput,
		capturedAt,
		isWorking,
		showStaleWarning,
		onClose,
		onRefresh
	}: {
		installs: HoudiniInstall[];
		installLabel: string;
		rawOutput: string | null;
		expandedOutput: string | null;
		capturedAt: string | null;
		isWorking: boolean;
		showStaleWarning: boolean;
		onClose: () => void;
		onRefresh: () => void;
	} = $props();

	let isExpanded = $state(true);
	let copyState = $state<'idle' | 'formatted' | 'raw'>('idle');
	let displayedOutput = $derived(isExpanded && expandedOutput ? expandedOutput : rawOutput);
	let filters = $state({ ...hconfigFilters });
	let formatted = $derived(formatHconfigOutput(displayedOutput));
	let report = $derived(hconfigReport(formatted, installs, filters));
	const uid = $props.id();
	function reveal(line: number) {
		document.getElementById(uid + '-line-' + line)?.scrollIntoView({ block: 'center' });
	}
	let formattedCapturedAt = $derived(capturedAt ? new Date(capturedAt).toLocaleString() : null);
	function formatHconfigOutput(output: string | null) {
		if (!output) return output ?? '';

		return output
			.split(/\r?\n/)
			.map((line) => {
				const match = line.match(/^((?:\s*(?:PATH|[A-Z_][A-Z0-9_]*_PATH)\s*(?::=|[:=])\s*))(.*)$/i);
				if (!match) return line;

				const value = match[2];
				const separator = value.includes(';') || /^[A-Za-z]:[\\/]/.test(value) ? ';' : ':';
				const paths = value.split(separator);
				return paths.length > 1
					? `${match[1]}\n${paths.map((path) => `    ${path}`).join('\n')}`
					: line;
			})
			.join('\n');
	}

	async function copyHconfigOutput(output: string | null, copyType: 'formatted' | 'raw') {
		if (!output || isWorking) return;
		await navigator.clipboard.writeText(output);
		copyState = copyType;
	}

	function refreshHconfig() {
		if (isWorking) return;
		onRefresh();
	}
</script>

<div class="issues-dialog-backdrop">
	<button
		type="button"
		class="issues-dialog-dismiss"
		aria-label="Close hconfig output"
		onclick={onClose}
	></button>
	<dialog open class="issues-dialog hconfig-dialog" aria-labelledby="hconfig-output-title">
		<div class="issues-dialog-header">
			<div>
				<h2 id="hconfig-output-title">hconfig output</h2>
				<p>{installLabel}</p>
			</div>
			<div class="hconfig-dialog-actions">
				<button
					type="button"
					class="dialog-close-button dialog-action-button"
					aria-label={isWorking ? 'Rescanning Houdini install' : 'Rescan Houdini install'}
					data-tooltip={isWorking ? 'Rescanning Houdini install' : 'Rescan Houdini install'}
					disabled={isWorking}
					onclick={refreshHconfig}
				>
					<RefreshCw
						class={isWorking ? 'animate-spin motion-reduce:animate-none' : ''}
						size={18}
						strokeWidth={1.8}
						aria-hidden="true"
					/>
				</button>
				<button
					type="button"
					class="dialog-close-button dialog-action-button"
					aria-label={copyState === 'formatted'
						? 'Formatted hconfig output copied'
						: 'Copy formatted hconfig output'}
					data-tooltip={copyState === 'formatted'
						? 'Formatted output copied'
						: 'Copy formatted output'}
					disabled={isWorking || displayedOutput === null}
					onclick={() => void copyHconfigOutput(formatted, 'formatted')}
					onmouseenter={() => (copyState = 'idle')}
				>
					{#if copyState === 'formatted'}
						<Check size={18} strokeWidth={1.8} aria-hidden="true" />
					{:else}
						<Copy size={18} strokeWidth={1.8} aria-hidden="true" />
					{/if}
				</button>
				<button
					type="button"
					class="dialog-close-button dialog-action-button"
					aria-label={copyState === 'raw' ? 'Raw hconfig output copied' : 'Copy raw hconfig output'}
					data-tooltip={copyState === 'raw' ? 'Raw output copied' : 'Copy raw output'}
					disabled={isWorking || rawOutput === null}
					onclick={() => void copyHconfigOutput(rawOutput, 'raw')}
					onmouseenter={() => (copyState = 'idle')}
				>
					{#if copyState === 'raw'}
						<Check size={18} strokeWidth={1.8} aria-hidden="true" />
					{:else}
						<Copy size={18} strokeWidth={1.8} aria-hidden="true" />
					{/if}
				</button>
				<button
					type="button"
					class="dialog-close-button"
					aria-label="Close hconfig output"
					onclick={onClose}
				>
					<X size={18} strokeWidth={1.8} aria-hidden="true" />
				</button>
			</div>
		</div>
		<label class="hconfig-toggle">
			<input
				type="checkbox"
				bind:checked={isExpanded}
				disabled={isWorking || expandedOutput === null}
			/>
			<span>Expand shortened Windows paths</span>
		</label>
		{#if formattedCapturedAt && !showStaleWarning}
			<p class="hconfig-last-run-label">
				<span>Last run</span>
				<time datetime={capturedAt ?? undefined}>{formattedCapturedAt}</time>
			</p>
		{:else if formattedCapturedAt && showStaleWarning}
			<p class="hconfig-stale-label">
				<span>Output may be stale</span>
				<time datetime={capturedAt ?? undefined}>Captured {formattedCapturedAt}</time>
			</p>
		{/if}
		<div class="log-layout">
			<aside aria-label="hconfig issues">
				<details>
					<summary title="Warning filters" aria-label="Warning filters" class="summary"
						><Settings size={16} />
						<strong
							>{report.warnings}
							{report.warnings === 1 ? 'warning' : 'warnings'}, {report.errors}
							{report.errors === 1 ? 'error' : 'errors'}</strong
						>
						{#if report.hidden}<small>{report.hidden} filtered</small>{/if}
					</summary><strong class="filters-title">Warning filters</strong>
					<p>
						Count and highlight these warnings in this dialog only. Reopening restores your Library
						settings.
					</p>
					{#each filterKeys as key (key)}
						<label
							><input
								type="checkbox"
								checked={!filters[key]}
								onchange={(e) => (filters[key] = !e.currentTarget.checked)}
							/>{filterLabels[key]}</label
						>
					{/each}
				</details>
				{#if isWorking}<p>Checking output…</p>{:else}
					{#each report.issues as issue (issue.line)}
						<button
							class="issue"
							type="button"
							title="Show first occurrence"
							onclick={() => reveal(issue.line)}
						>
							<strong class={issue.kind}
								>{issue.kind === 'error' ? 'Error' : 'Warning'}{issue.count > 1
									? ' ×' + issue.count
									: ''}</strong
							>
							<span>{issue.message}</span></button
						>
					{:else}<p>{report.hidden ? 'All warnings filtered' : 'No issues found'}</p>{/each}{/if}
			</aside>
			<pre
				class="hconfig-output">{#each formatted.split('\n') as line, index (index)}{@const issue =
						report.highlighted.get(index)}{index ? '\n' : ''}{#if issue !== undefined}<span
							class={issue}
							id={uid + '-line-' + index}>{line}</span
						>{:else}{line}{/if}{/each}</pre>
		</div>
	</dialog>
</div>

<style>
	.issues-dialog-backdrop {
		position: fixed;
		inset: 0;
		z-index: 9000;
		display: grid;
		place-items: center;
		padding: 24px;
		background: rgba(9, 14, 15, 0.72);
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
		box-sizing: border-box;
		width: min(1300px, calc(100vw - 48px));
		height: min(1100px, calc(100dvh - 48px));
		min-width: 0;
		max-width: 100%;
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
		gap: 20px;
	}

	.issues-dialog-header h2 {
		margin: 0;
		font-size: 22px;
		font-weight: 600;
	}

	.issues-dialog-header p {
		margin: 7px 0 0;
		color: var(--text-muted);
		font-size: 14px;
	}

	.hconfig-stale-label {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 12px 0 0;
		color: #f2a35d;
		font-size: 12px;
	}

	.hconfig-stale-label time {
		color: #c98249;
	}

	.hconfig-last-run-label {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 12px 0 0;
		color: var(--text-muted);
		font-size: 12px;
	}

	.hconfig-last-run-label time {
		color: var(--text-dim);
	}

	.hconfig-dialog-actions {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.hconfig-toggle {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 16px;
		color: var(--text-muted);
		font-size: 13px;
	}

	.hconfig-toggle input {
		accent-color: #df6d58;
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

	.dialog-close-button:disabled {
		cursor: default;
		opacity: 0.45;
	}

	.log-layout {
		display: grid;
		grid-template-columns: clamp(225px, 23vw, 305px) minmax(0, 1fr);
		gap: 1rem;
		margin-top: 1rem;
		min-height: 0;
		flex: 1;
		grid-template-rows: minmax(0, 1fr);
	}
	aside {
		overflow: auto;
		overflow-wrap: anywhere;
		font-size: 13px;
		color: var(--text);
		padding-right: 0.5rem;
	}
	.summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	aside p,
	small {
		color: var(--text-muted);
	}
	aside p {
		margin: 0.6rem 0;
	}
	details {
		margin: 0.65rem 0;
		padding: 0.55rem;
		border: 1px solid var(--line);
		border-radius: 5px;
	}
	summary {
		cursor: pointer;
		font-weight: 600;
	}
	.filters-title {
		display: block;
		margin-top: 0.75rem;
	}
	aside label {
		display: flex;
		gap: 0.5rem;
		align-items: baseline;
		cursor: pointer;
		margin-top: 0.5rem;
	}
	aside input {
		accent-color: var(--accent-orange);
	}
	.issue {
		display: grid;
		gap: 0.2rem;
		text-align: left;
		background: none;
		border: 0;
		border-top: 1px solid var(--line);
		padding: 0.6rem 0.3rem;
		width: 100%;
		font: inherit;
		color: inherit;
		cursor: pointer;
		overflow-wrap: anywhere;
	}
	.issue:hover,
	summary:hover {
		background: var(--hpm-hover-bg-strong);
	}
	.issue:focus-visible,
	summary:focus-visible {
		outline: 2px solid var(--accent-orange);
		outline-offset: -2px;
	}
	.issue:active {
		filter: brightness(0.8);
	}
	.warning {
		color: #facc15;
	}
	.error {
		color: #ff8181;
	}
	@media (max-width: 740px) {
		.log-layout {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(0, 35%) minmax(0, 1fr);
			gap: 0.5rem;
		}
	}
	.hconfig-output {
		flex: 1;
		min-height: 0;
		min-width: 0;
		overflow-wrap: anywhere;
		margin: 0;
		overflow: auto;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(0, 0, 0, 0.16);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 14px;
		line-height: 1.45;
		white-space: pre-wrap;
		word-break: break-word;
	}
</style>
