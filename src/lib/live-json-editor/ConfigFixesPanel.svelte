<script lang="ts">
	import { Check, TriangleAlert } from '@lucide/svelte';
	import type { PackageConfigIssue } from '#lib/houdini/types.ts';
	import { pathAliasConflictDescription, type ConfigFixState } from './config-editor';
	import { configAutofixCatalog } from './config-autofix-catalog';
	import ConfigFixTable from './ConfigFixTable.svelte';

	type Props = {
		state: ConfigFixState;
		disabled?: boolean;
		fixesDisabled?: boolean;
		idPrefix?: string;
		layout?: 'stacked' | 'table';
		manifestIssues?: PackageConfigIssue[];
		manifestFatal?: boolean;
		manifestUninspected?: boolean;
		manifestDraftError?: string;
		showHpmMetadataToggle?: boolean;
		includeHpmMetadata?: boolean;
		onHpmMetadataChange?: (value: boolean) => void;
		highlightedControllerId?: string | null;
	};

	let {
		state = $bindable(),
		disabled = false,
		fixesDisabled = disabled,
		idPrefix = 'config',
		layout = 'stacked',
		manifestIssues = [],
		manifestFatal = false,
		manifestUninspected = false,
		manifestDraftError = '',
		showHpmMetadataToggle = false,
		includeHpmMetadata = $bindable(true),
		onHpmMetadataChange,
		highlightedControllerId = null
	}: Props = $props();

	function toggleFixCard(event: MouseEvent | KeyboardEvent, toggle: () => void): void {
		if (fixesDisabled) return;
		if (event.target instanceof HTMLElement && event.target.closest('input, label, select')) return;
		if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
		if (event instanceof KeyboardEvent) event.preventDefault();
		toggle();
	}

	function autofixLabel(id: (typeof configAutofixCatalog)[number]['id']): string {
		return configAutofixCatalog.find((entry) => entry.id === id)?.label ?? id;
	}

	function issueApplied(issue: PackageConfigIssue): boolean {
		switch (issue.code) {
			case 'path-alias-location':
				return state.applyPathAliasLocationFix;
			case 'path-alias-conflict':
				return state.applyPathAliasFix;
			case 'deprecated-path':
				return state.migrateLegacyPath;
			case 'invalid-json':
				return state.applyJsonSyntaxFix;
			case 'unrecognized-config':
				return state.applyAddPathFix;
			default:
				return false;
		}
	}
</script>

<div class:config-fix-table-mode={layout === 'table'} class="config-fix-mode">
	{#if showHpmMetadataToggle}
		<section
			class="config-final-preview-section"
			aria-labelledby={`${idPrefix}-final-config-title`}
		>
			<div class="config-final-preview-heading">
				<div>
					<strong id={`${idPrefix}-final-config-title`}>HPM Metadata</strong>
					<p>Adds repository and version details so HPM can identify and track this plugin.</p>
				</div>
				<label class="config-final-preview-toggle">
					<input
						type="checkbox"
						checked={includeHpmMetadata}
						onchange={(event) => {
							includeHpmMetadata = (event.currentTarget as HTMLInputElement).checked;
							if (!includeHpmMetadata) state.applyHpmMetadataRefresh = false;
							onHpmMetadataChange?.(includeHpmMetadata);
						}}
						{disabled}
					/>
					<span>Append HPM metadata</span>
				</label>
			</div>
		</section>
	{/if}
	<ConfigFixTable
		bind:state
		disabled={fixesDisabled || !includeHpmMetadata}
		{includeHpmMetadata}
		{idPrefix}
		{manifestIssues}
		{manifestUninspected}
		{manifestDraftError}
		{highlightedControllerId}
	/>

	<div class:config-fix-legacy-hidden={layout === 'table'} class="config-fix-layout">
		<div class="config-fix-warning-cell">
			{#if manifestIssues.length || manifestDraftError || manifestUninspected || state.undefinedVariableReferences.length}
				<section
					class="config-warnings"
					class:has-fatal={(manifestFatal && !state.applyJsonSyntaxFix) ||
						(Boolean(manifestDraftError) && !state.applyJsonSyntaxFix)}
					aria-labelledby={`${idPrefix}-config-warnings-title`}
					class:hpm-controller-highlight={highlightedControllerId === 'manifest-draft-error' ||
						highlightedControllerId === 'undefined-variable'}
				>
					<div class="config-warnings-heading">
						<TriangleAlert size={17} strokeWidth={1.9} aria-hidden="true" />
						<div>
							<h3 id={`${idPrefix}-config-warnings-title`}>Warnings</h3>
							<p>Review these manifest issues before installing.</p>
						</div>
					</div>
					{#if state.jsonSyntaxFixText}
						<div
							class={[
								'config-warning-message',
								{ 'config-warning-applied': state.applyJsonSyntaxFix }
							]}
						>
							{#if state.applyJsonSyntaxFix}
								<Check class="config-applied-check" size={14} strokeWidth={2} aria-hidden="true" />
							{:else}
								<TriangleAlert size={14} strokeWidth={1.9} aria-hidden="true" />
							{/if}
							<span class="config-warning-error">
								{state.jsonSyntaxFixIssueText || manifestDraftError}
							</span>
						</div>
						<label class="config-fix-toggle" data-autofix-id="fix-json-syntax">
							<input type="checkbox" bind:checked={state.applyJsonSyntaxFix} {disabled} />
							<span>{autofixLabel('fix-json-syntax')}</span>
						</label>
					{:else if manifestDraftError}
						<p class="config-warning-error">{manifestDraftError}</p>
					{/if}
					{#if manifestIssues.some((issue) => issue.code === 'unrecognized-config') || state.applyAddPathFix}
						<label class="config-fix-toggle" data-autofix-id="enable-path-key">
							<input type="checkbox" bind:checked={state.applyAddPathFix} {disabled} />
							<span>{autofixLabel('enable-path-key')}</span>
						</label>
					{/if}
					{#if manifestIssues.some((issue) => issue.code !== 'invalid-json')}
						<ul>
							{#each manifestIssues as issue (issue.code)}
								{#if issue.code !== 'invalid-json'}
									<li
										class={[
											'config-warning-message',
											{ 'config-warning-applied': issueApplied(issue) }
										]}
									>
										{#if issueApplied(issue)}
											<Check
												class="config-applied-check"
												size={14}
												strokeWidth={2}
												aria-hidden="true"
											/>
										{:else}
											<TriangleAlert size={14} strokeWidth={1.9} aria-hidden="true" />
										{/if}
										<span>{issue.message}</span>
									</li>
								{/if}
							{/each}
						</ul>
					{:else if manifestUninspected}
						<p class="config-warning-note">
							This manifest was not fetched during discovery. HPM will validate the checked-out file
							before installation.
						</p>
					{/if}
					{#if state.undefinedVariableReferences.length}
						<ul>
							{#each state.undefinedVariableReferences as reference (reference)}
								<li>Replace or define <code>{`$${reference}`}</code> before saving.</li>
							{/each}
						</ul>
					{/if}
				</section>
			{/if}
		</div>

		<div class="config-fix-controls">
			{#if (state.staleHpmMetadata && includeHpmMetadata) || state.sourcePathFixCandidates.length || state.pathAliasConflict || state.pathAliasLocationIssue || state.config.path !== undefined}
				<div class="config-fixes-section" aria-labelledby={`${idPrefix}-config-fixes-title`}>
					<div class="config-fixes-heading">
						<div>
							<strong id={`${idPrefix}-config-fixes-title`}>Auto-fixes</strong>
							<p>Choose which detected fixes to apply when saving.</p>
						</div>
					</div>
					{#if state.staleHpmMetadata && includeHpmMetadata}
						<div
							class="config-fix-option"
							data-autofix-id="refresh-hpm-metadata"
							role="button"
							tabindex="0"
							aria-pressed={state.applyHpmMetadataRefresh}
							onclick={(event) =>
								toggleFixCard(
									event,
									() => (state.applyHpmMetadataRefresh = !state.applyHpmMetadataRefresh)
								)}
							onkeydown={(event) =>
								toggleFixCard(
									event,
									() => (state.applyHpmMetadataRefresh = !state.applyHpmMetadataRefresh)
								)}
						>
							<label class="config-fix-toggle">
								<input
									type="checkbox"
									bind:checked={state.applyHpmMetadataRefresh}
									disabled={fixesDisabled || !includeHpmMetadata}
								/>
								<span>{autofixLabel('refresh-hpm-metadata')}</span>
							</label>
							<p class="config-fix-description">
								Replace malformed, legacy, or stale HPM metadata with the standard live Git fields:
								managed, repository, version, resolvedCommit, and resolvedPath.
							</p>
						</div>
					{/if}
					{#if state.pathAliasLocationIssue}
						<div
							class:hpm-controller-highlight={highlightedControllerId === 'path-alias-location'}
							class="config-fix-option"
							data-autofix-id="normalize-path-alias-locations"
							role="button"
							tabindex="0"
							aria-pressed={state.applyPathAliasLocationFix}
							onclick={(event) =>
								toggleFixCard(
									event,
									() => (state.applyPathAliasLocationFix = !state.applyPathAliasLocationFix)
								)}
							onkeydown={(event) =>
								toggleFixCard(
									event,
									() => (state.applyPathAliasLocationFix = !state.applyPathAliasLocationFix)
								)}
						>
							<label class="config-fix-toggle">
								<input
									type="checkbox"
									bind:checked={state.applyPathAliasLocationFix}
									disabled={fixesDisabled}
								/>
								<span>{autofixLabel('normalize-path-alias-locations')}</span>
							</label>
							<p class="config-fix-description">
								Move <code>hpath</code> to the JSON root and <code>HOUDINI_PATH</code> into an
								object in
								<code>env[]</code>.
							</p>
						</div>
					{/if}
					{#if state.sourcePathFixCandidates.length}
						<div
							class:hpm-controller-highlight={highlightedControllerId === 'source-path-fix'}
							class="config-fix-option"
							data-autofix-id="restore-source-path"
							role="button"
							tabindex="0"
							aria-pressed={state.applySourcePathFix}
							onclick={(event) =>
								toggleFixCard(event, () => (state.applySourcePathFix = !state.applySourcePathFix))}
							onkeydown={(event) =>
								toggleFixCard(event, () => (state.applySourcePathFix = !state.applySourcePathFix))}
						>
							<label class="config-fix-toggle">
								<input
									type="checkbox"
									bind:checked={state.applySourcePathFix}
									disabled={fixesDisabled}
								/>
								<span>{autofixLabel('restore-source-path')}</span>
							</label>
							<p class="config-fix-description">
								Replace the removed HPM source with a path already used by another config for this
								plugin.
							</p>
							{#if state.sourcePathFixCandidates.length > 1}
								<label class="install-dialog-field config-fix-source-field">
									<span>Existing plugin source</span>
									<select
										aria-label="Existing plugin source"
										bind:value={state.sourcePathFixPath}
										disabled={!state.applySourcePathFix || fixesDisabled}
									>
										{#each state.sourcePathFixCandidates as candidate (candidate)}
											<option value={candidate}>{candidate}</option>
										{/each}
									</select>
								</label>
							{:else}
								<code class="config-fix-source-value">{state.sourcePathFixPath}</code>
							{/if}
						</div>
					{/if}
					{#if state.pathAliasConflict}
						<div
							class:hpm-controller-highlight={highlightedControllerId === 'path-alias-conflict'}
							class="config-fix-option"
							data-autofix-id="resolve-path-alias-conflict"
							role="button"
							tabindex="0"
							aria-pressed={state.applyPathAliasFix}
							onclick={(event) =>
								toggleFixCard(event, () => (state.applyPathAliasFix = !state.applyPathAliasFix))}
							onkeydown={(event) =>
								toggleFixCard(event, () => (state.applyPathAliasFix = !state.applyPathAliasFix))}
						>
							<label class="config-fix-toggle">
								<input
									type="checkbox"
									bind:checked={state.applyPathAliasFix}
									disabled={fixesDisabled}
								/>
								<span>{autofixLabel('resolve-path-alias-conflict')}</span>
							</label>
							<p class="config-fix-description">
								{pathAliasConflictDescription(state.pathAliasConflict)}
							</p>
							{#if state.applyPathAliasFix}
								<div
									class="config-alias-options"
									role="radiogroup"
									aria-label="Path alias resolution"
								>
									{#if !state.pathAliasConflict.houdiniPathUsedAsVariable}
										<label>
											<input
												type="radio"
												name={`${idPrefix}-path-alias`}
												value="keep-hpath"
												bind:group={state.pathAliasResolution}
												disabled={fixesDisabled}
											/>
											<span>Keep <code>hpath</code></span>
										</label>
									{/if}
									{#if !state.pathAliasConflict.hpathUsedAsVariable}
										<label>
											<input
												type="radio"
												name={`${idPrefix}-path-alias`}
												value="keep-HOUDINI_PATH"
												bind:group={state.pathAliasResolution}
												disabled={fixesDisabled}
											/>
											<span>Keep <code>HOUDINI_PATH</code></span>
										</label>
									{/if}
									{#if state.pathAliasConflict.hpathUsedAsVariable}
										<label>
											<input
												type="radio"
												name={`${idPrefix}-path-alias`}
												value="replace-HOUDINI_PATH"
												bind:group={state.pathAliasResolution}
												disabled={fixesDisabled}
											/>
											<span>Replace <code>$hpath</code> with <code>$HOUDINI_PATH</code></span>
										</label>
									{/if}
									{#if state.pathAliasConflict.houdiniPathUsedAsVariable}
										<label>
											<input
												type="radio"
												name={`${idPrefix}-path-alias`}
												value="replace-hpath"
												bind:group={state.pathAliasResolution}
												disabled={fixesDisabled}
											/>
											<span>Replace <code>$HOUDINI_PATH</code> with <code>$hpath</code></span>
										</label>
									{/if}
								</div>
							{/if}
						</div>
					{/if}
					{#if state.config.path !== undefined}
						<div
							class:hpm-controller-highlight={highlightedControllerId === 'deprecated-path'}
							class="config-fix-option"
							data-autofix-id="replace-deprecated-path"
							role="button"
							tabindex="0"
							aria-pressed={state.migrateLegacyPath}
							onclick={(event) =>
								toggleFixCard(event, () => (state.migrateLegacyPath = !state.migrateLegacyPath))}
							onkeydown={(event) =>
								toggleFixCard(event, () => (state.migrateLegacyPath = !state.migrateLegacyPath))}
						>
							<div class="config-deprecated-path-fix">
								<label class="config-fix-toggle">
									<input
										type="checkbox"
										bind:checked={state.migrateLegacyPath}
										disabled={fixesDisabled}
									/>
									<span>{autofixLabel('replace-deprecated-path')}</span>
									<span class="config-fix-alias-choice">
										<select
											aria-label="Replacement alias for deprecated path"
											bind:value={state.legacyPathAlias}
											disabled={fixesDisabled}
										>
											<option value="hpath">hpath</option>
											<option value="HOUDINI_PATH">HOUDINI_PATH</option>
										</select>
									</span>
								</label>
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</div>
	</div>
</div>

<style>
	.install-dialog-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.install-dialog-field > span {
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.config-fix-alias-choice {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0 9px;
		color: var(--text-muted);
		font-size: 12px;
	}

	.config-deprecated-path-fix {
		display: flex;
		align-items: center;
		gap: 7px;
	}

	.config-fix-alias-choice select {
		padding: 5px 7px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font: inherit;
	}

	.install-dialog-field select {
		padding: 6px 8px;
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.35);
		color: var(--text);
		cursor: pointer;
	}

	.config-fixes-section {
		display: grid;
		gap: 10px;
		padding: 12px;
		border: 1px solid rgba(211, 155, 56, 0.38);
		border-radius: 5px;
		background: rgba(211, 155, 56, 0.06);
	}

	.config-final-preview-section {
		display: grid;
		gap: 10px;
		padding: 12px;
		border: 1px solid rgba(57, 155, 130, 0.35);
		border-radius: 5px;
		background: rgba(57, 155, 130, 0.06);
	}

	.config-final-preview-heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.config-final-preview-heading strong {
		color: #b8ded2;
		font-size: 12px;
	}

	.config-final-preview-heading p {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 11px;
		line-height: 1.4;
	}

	.config-final-preview-toggle {
		display: inline-flex;
		align-items: center;
		flex: 0 0 auto;
		gap: 6px;
		color: var(--text-muted);
		font-size: 11px;
	}

	.config-final-preview-toggle input {
		margin: 0;
		accent-color: #399b82;
	}

	.config-fix-layout {
		display: grid;
		gap: 12px;
	}

	.config-fix-legacy-hidden {
		display: none;
	}

	.config-fix-controls {
		display: grid;
		min-width: 0;
		gap: 10px;
	}

	.config-warnings {
		display: grid;
		gap: 8px;
		padding: 12px;
		border: 1px solid rgba(223, 109, 88, 0.42);
		border-radius: 5px;
		background: rgba(223, 109, 88, 0.08);
	}

	.config-warnings-heading {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		color: #f0a18f;
	}

	.config-warnings-heading h3 {
		margin: 0;
		font-size: 12px;
	}

	.config-warnings-heading p,
	.config-warnings ul {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.config-warnings ul {
		padding-left: 24px;
	}

	.config-warning-message {
		display: flex;
		align-items: flex-start;
		gap: 7px;
	}

	.config-warning-message :global(svg) {
		flex: 0 0 auto;
		margin-top: 1px;
		color: #d7a84c;
	}

	.config-warning-message.config-warning-applied :global(svg) {
		color: #55b79d;
	}

	.config-warning-note,
	.config-warning-error {
		margin: 8px 0 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.config-warning-error {
		color: #ffb09f;
	}

	.config-warnings code,
	.config-fix-description code,
	.config-alias-options code {
		color: #f0c875;
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 0.95em;
	}

	.config-fixes-heading strong {
		color: #f0c875;
		font-size: 12px;
	}

	.config-fixes-heading p,
	.config-fix-description {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.config-fix-option {
		display: grid;
		gap: 8px;
		padding: 10px;
		border: 1px solid rgba(211, 155, 56, 0.25);
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.12);
		cursor: pointer;
	}

	.config-fix-option:hover,
	.config-fix-option:focus-visible {
		border-color: rgba(57, 155, 130, 0.55);
		outline: none;
	}

	.config-fix-toggle {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 8px;
		min-height: 32px;
		box-sizing: border-box;
		padding: 8px 9px 8px 39px;
		color: var(--text-dim);
		font-size: 12px;
		font-weight: 600;
		line-height: 1.4;
		cursor: pointer;
	}

	.config-fix-toggle:has(input:checked) {
		border-color: rgba(57, 155, 130, 0.58);
		background: rgba(57, 155, 130, 0.12);
		color: #b8ded2;
	}

	.config-fix-toggle input {
		position: absolute;
		top: 50%;
		left: 0;
		z-index: 1;
		width: 30px;
		height: 30px;
		margin: 0;
		cursor: pointer;
		opacity: 0;
		transform: translateY(-50%);
	}

	.config-fix-toggle::before {
		position: absolute;
		top: 50%;
		left: 9px;
		width: 22px;
		height: 22px;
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

	.config-fix-toggle::after {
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

	.config-fix-toggle:has(input:checked)::before {
		border-color: #3d9b7c;
		background: #2e8065;
	}

	.config-fix-toggle:has(input:checked)::after {
		opacity: 1;
	}

	.config-fix-toggle:has(input:focus-visible) {
		outline: 3px solid rgba(59, 155, 130, 0.26);
		outline-offset: 1px;
	}

	.config-fix-source-field {
		gap: 5px;
	}

	.config-fix-source-field select {
		width: 100%;
		min-width: 0;
		padding: 8px 9px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--surface-raised);
		color: var(--text);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
	}

	.config-fix-source-field select:focus-visible {
		border-color: #399b82;
		outline: 2px solid rgba(57, 155, 130, 0.24);
		outline-offset: 1px;
	}

	.config-fix-source-value {
		display: block;
		padding: 7px 9px;
		border: 1px solid rgba(211, 155, 56, 0.2);
		border-radius: 4px;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		overflow-wrap: anywhere;
	}

	.config-alias-options {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.config-alias-options label {
		position: relative;
		display: flex;
		align-items: center;
		gap: 7px;
		min-height: 32px;
		box-sizing: border-box;
		padding: 7px 9px 7px 39px;
		border: 1px solid rgba(211, 155, 56, 0.4);
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.12);
		color: var(--text-dim);
		cursor: pointer;
	}

	.config-alias-options label:has(input:checked) {
		border-color: rgba(57, 155, 130, 0.65);
		background: rgba(57, 155, 130, 0.12);
		color: #b8ded2;
	}

	.config-alias-options input {
		position: absolute;
		top: 50%;
		left: 0;
		z-index: 1;
		width: 30px;
		height: 30px;
		margin: 0;
		cursor: pointer;
		opacity: 0;
		transform: translateY(-50%);
	}

	.config-alias-options label::before {
		position: absolute;
		top: 50%;
		left: 11px;
		width: 18px;
		height: 18px;
		box-sizing: border-box;
		border: 1px solid var(--line-strong);
		border-radius: 50%;
		background: rgba(8, 14, 16, 0.5);
		content: '';
		transform: translateY(-50%);
		transition:
			background 140ms ease,
			border-color 140ms ease;
	}

	.config-alias-options label::after {
		position: absolute;
		top: 50%;
		left: 20px;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: #f2fff9;
		content: '';
		opacity: 0;
		transform: translate(-50%, -50%);
		transition: opacity 140ms ease;
	}

	.config-alias-options label:has(input:checked)::before {
		border-color: #3d9b7c;
		background: #2e8065;
	}

	.config-alias-options label:has(input:checked)::after {
		opacity: 1;
	}

	.config-alias-options label:has(input:focus-visible) {
		outline: 3px solid rgba(59, 155, 130, 0.26);
		outline-offset: 1px;
	}
</style>
