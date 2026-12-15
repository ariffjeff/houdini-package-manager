<script lang="ts">
	import { resolve } from '$app/paths';
	import { BookOpen, X } from '@lucide/svelte';
	import GithubLogo from '#lib/assets/GithubLogo.svelte';
	import HpmLogo from '#lib/assets/HpmLogo.svelte';
	import { openSettingsDialog, settingsDialogState } from '#lib/settings/settings-dialog.svelte.ts';
	import {
		CURRENT_HPM_VERSION,
		fetchHpmReleases,
		isHpmUpdateAvailable,
		isHpmVersionLatest,
		type HpmRelease
	} from '#lib/settings/hpm-updater.ts';

	type AppSection = 'library' | 'discover' | 'configure' | 'installs' | 'migrate' | 'developer';

	let { activeSection }: { activeSection: AppSection } = $props();
	let updaterOpen = $state(false);
	let releases = $state<HpmRelease[]>([]);
	let selectedReleaseId = $state<number | null>(null);
	let updaterLoading = $state(false);
	let updaterError = $state('');
	let updateCheckComplete = $state(false);
	let selectedRelease = $derived(
		releases.find((release) => release.id === selectedReleaseId) ?? releases[0] ?? null
	);
	let latestReleaseInstalled = $derived(
		updateCheckComplete && isHpmVersionLatest(CURRENT_HPM_VERSION, releases[0]?.tag_name)
	);
	let newerReleaseAvailable = $derived(
		updateCheckComplete && isHpmUpdateAvailable(CURRENT_HPM_VERSION, releases[0]?.tag_name)
	);

	async function refreshReleases() {
		updaterLoading = true;
		updaterError = '';
		updateCheckComplete = false;
		try {
			releases = await fetchHpmReleases();
			if (!releases.some((release) => release.id === selectedReleaseId)) {
				selectedReleaseId = releases[0]?.id ?? null;
			}
			updateCheckComplete = true;
		} catch (error) {
			updaterError = error instanceof Error ? error.message : 'Unable to check GitHub releases.';
		} finally {
			updaterLoading = false;
		}
	}

	function openUpdater() {
		updaterOpen = true;
	}

	function closeUpdater() {
		updaterOpen = false;
	}

	function openSelectedRelease(url: string) {
		if (url) window.open(url, '_blank', 'noopener,noreferrer');
	}

	function handleUpdaterBackdrop(event: MouseEvent) {
		if (event.target === event.currentTarget) closeUpdater();
	}

	function handleSettingsClick(event: MouseEvent) {
		event.preventDefault();
		openSettingsDialog();
	}
</script>

<header class="app-header mx-auto border-white/10 py-4.5 lg:py-5.5">
	<a class="app-logo flex items-center" href={resolve('')} aria-label="HPM home">
		<HpmLogo class="h-7.5 w-auto" color="var(--accent-orange)" aria-hidden="true" />
	</a>
	<nav class="app-nav flex items-center gap-6.5 overflow-x-auto" aria-label="Primary navigation">
		<a class={{ active: activeSection === 'library' }} href={resolve('')}>Library</a>
		<a class={{ active: activeSection === 'discover' }} href={resolve('discover')}>Discover</a>
		<a class={{ active: activeSection === 'configure' }} href={resolve('configure')}>Configure</a>
		<a class={{ active: activeSection === 'installs' }} href={resolve('installs')}>Installs</a>
		<a class={{ active: activeSection === 'migrate' }} href={resolve('migrate')}>Migrate</a>
		<a class={{ active: activeSection === 'developer' }} href={resolve('developer')}>Developer</a>
		<a
			href={resolve('settings')}
			aria-haspopup="dialog"
			aria-expanded={settingsDialogState.open}
			onclick={handleSettingsClick}>Settings</a
		>
	</nav>
	<ul class="header-resource-links flex flex-row gap-4" aria-label="Resources">
		<li>
			<button
				type="button"
				class="hpm-version-button"
				aria-haspopup="dialog"
				aria-expanded={updaterOpen}
				onclick={openUpdater}
				title="Check for HPM releases"
			>
				<span>HPM</span>
				<strong>v{CURRENT_HPM_VERSION}</strong>
			</button>
		</li>
		<li>
			<a
				href="https://houpm.com"
				target="_blank"
				rel="noopener noreferrer"
				title="houpm.com"
				aria-label="houpm.com"
			>
				<HpmLogo class="resource-hpm-logo" color="var(--text-muted)" aria-hidden="true" />
			</a>
		</li>
		<li>
			<a
				href="https://github.com/ariffjeff/houdini-package-manager"
				target="_blank"
				rel="noopener noreferrer"
				title="HPM GitHub repo"
				aria-label="HPM GitHub repo"
			>
				<GithubLogo class="resource-github-logo" color="var(--text-muted)" aria-hidden="true" />
			</a>
		</li>
		<li>
			<a
				href="https://www.sidefx.com/docs/houdini/ref/plugins.html"
				target="_blank"
				rel="noopener noreferrer"
				title="Houdini package docs"
				aria-label="Houdini package docs"
			>
				<BookOpen size={18} strokeWidth={1.8} aria-hidden="true" />
			</a>
		</li>
	</ul>
</header>

{#if updaterOpen}
	<div class="updater-backdrop" role="presentation" onclick={handleUpdaterBackdrop}>
		<dialog open class="updater-dialog" aria-labelledby="hpm-updater-title">
			<header class="updater-header">
				<div>
					<p class="updater-eyebrow">HPM version</p>
					<h2 id="hpm-updater-title">Installed: v{CURRENT_HPM_VERSION}</h2>
				</div>
				<button
					type="button"
					class="updater-close"
					aria-label="Close HPM updater"
					onclick={closeUpdater}
				>
					<X size={16} strokeWidth={2} aria-hidden="true" />
				</button>
			</header>

			<div class="updater-body">
				<div class="updater-actions">
					<label for="hpm-release-select">Available release</label>
					<select
						id="hpm-release-select"
						bind:value={selectedReleaseId}
						disabled={updaterLoading || releases.length === 0}
					>
						{#if releases.length === 0}
							<option value={null}>No releases loaded</option>
						{:else}
							{#each releases as release (release.id)}
								<option value={release.id}>
									{release.tag_name}{release.prerelease ? ' (pre-release)' : ''}
								</option>
							{/each}
						{/if}
					</select>
					<button
						type="button"
						class="refresh-button"
						onclick={() => void refreshReleases()}
						disabled={updaterLoading}
					>
						{updaterLoading ? 'Checking...' : 'Check for updates'}
					</button>
				</div>

				{#if latestReleaseInstalled}
					<p class="updater-status" role="status">Latest version installed</p>
				{:else if newerReleaseAvailable && releases[0]}
					<div class="updater-update" role="status">
						<div>
							<p>Newer release available</p>
							<strong>{releases[0].tag_name}</strong>
						</div>
						<button
							type="button"
							class="upgrade-button"
							onclick={() => openSelectedRelease(releases[0]?.html_url ?? '')}
						>
							Upgrade
						</button>
					</div>
				{/if}

				{#if updaterError}
					<p class="updater-error" role="alert">{updaterError}</p>
				{:else if selectedRelease}
					<section class="release-details" aria-live="polite">
						<h3>{selectedRelease.name || selectedRelease.tag_name}</h3>
						<p class="release-meta">
							{selectedRelease.tag_name}
							{#if selectedRelease.published_at}
								· {new Date(selectedRelease.published_at).toLocaleDateString()}
							{/if}
							{#if selectedRelease.prerelease}
								· Pre-release
							{/if}
						</p>
						{#if selectedRelease.body}
							<p class="release-notes">{selectedRelease.body.slice(0, 600)}</p>
						{/if}
						<div class="release-actions">
							<button
								type="button"
								class="install-release-button"
								onclick={() => openSelectedRelease(selectedRelease?.html_url ?? '')}
							>
								Install {selectedRelease.tag_name}
							</button>
							<button
								type="button"
								class="open-release-button"
								aria-label="Open release on GitHub"
								title="Open release on GitHub"
								onclick={() => openSelectedRelease(selectedRelease?.html_url ?? '')}
							>
								<GithubLogo class="release-github-logo" color="currentColor" aria-hidden="true" />
							</button>
						</div>
					</section>
				{:else if !updaterLoading}
					<p class="updater-empty">No GitHub releases are available.</p>
				{/if}
			</div>
		</dialog>
	</div>
{/if}

<style>
	.app-header {
		display: grid;
		width: 100%;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		gap: 24px;
	}

	.app-logo {
		justify-self: start;
	}

	.app-nav {
		justify-self: center;
		justify-content: center;
	}

	.header-resource-links {
		justify-self: end;
		align-items: center;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.header-resource-links a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 6px;
		border-radius: 4px;
		color: var(--text-muted);
	}

	.header-resource-links a:hover,
	.header-resource-links a:focus-visible {
		background: rgba(255, 255, 255, 0.06);
		color: var(--text);
		outline: none;
	}

	.hpm-version-button {
		display: inline-flex;
		align-items: baseline;
		gap: 5px;
		height: 34px;
		padding: 7px 9px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(7, 14, 15, 0.48);
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		cursor: pointer;
	}

	.hpm-version-button strong {
		color: var(--text);
		font-size: 11px;
	}

	.hpm-version-button:hover,
	.hpm-version-button:focus-visible {
		border-color: var(--line-strong);
		background: rgba(255, 255, 255, 0.06);
		outline: none;
	}

	.updater-backdrop {
		position: fixed;
		z-index: 100;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 24px;
		background: rgba(4, 8, 9, 0.42);
	}

	.updater-dialog {
		position: relative;
		left: auto;
		right: auto;
		width: min(460px, calc(100vw - 32px));
		max-height: calc(100dvh - 96px);
		overflow-y: auto;
		margin: 0;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		background: #111b1d;
		color: var(--text);
		box-shadow: 0 24px 80px rgba(0, 0, 0, 0.55);
	}

	.updater-header,
	.updater-body {
		padding: 20px;
	}

	.updater-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		border-bottom: 1px solid var(--line);
	}

	.updater-eyebrow {
		margin: 0 0 5px;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 10px;
		text-transform: uppercase;
	}

	.updater-header h2,
	.release-details h3 {
		margin: 0;
	}

	.updater-close {
		display: inline-grid;
		width: 32px;
		height: 32px;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}

	.updater-close:hover,
	.updater-close:focus-visible {
		background: rgba(255, 255, 255, 0.06);
		color: var(--text);
		outline: none;
	}

	.updater-actions {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 8px;
		align-items: end;
	}

	.updater-actions label {
		grid-column: 1 / -1;
		color: var(--text-dim);
		font-size: 12px;
	}

	.updater-actions select {
		min-width: 0;
		height: 38px;
		padding: 0 10px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: #0b1314;
		color: var(--text);
	}

	.refresh-button,
	.open-release-button {
		height: 38px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.04);
		color: var(--text);
		font-size: 12px;
		cursor: pointer;
	}

	.refresh-button {
		padding: 0 12px;
	}

	.release-details {
		margin-top: 18px;
		padding-top: 18px;
		border-top: 1px solid var(--line);
	}

	.release-meta {
		margin: 6px 0 12px;
		color: var(--text-dim);
		font-size: 12px;
	}

	.release-notes {
		max-height: 180px;
		overflow-y: auto;
		white-space: pre-wrap;
		color: var(--text-muted);
		font-size: 13px;
	}

	.release-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.install-release-button {
		height: 38px;
		padding: 0 12px;
		border: 1px solid rgba(139, 208, 166, 0.55);
		border-radius: 5px;
		background: rgba(139, 208, 166, 0.14);
		color: #b9eccd;
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
	}

	.install-release-button:hover,
	.install-release-button:focus-visible {
		border-color: #8bd0a6;
		background: rgba(139, 208, 166, 0.22);
		color: #d3f4e1;
		outline: none;
	}

	.open-release-button {
		display: inline-grid;
		width: 38px;
		height: 38px;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.04);
		color: var(--text-muted);
		text-decoration: none;
		cursor: pointer;
	}

	.open-release-button :global(.release-github-logo) {
		width: 18px;
		height: 18px;
	}

	.open-release-button:hover,
	.open-release-button:focus-visible {
		border-color: rgba(255, 255, 255, 0.22);
		background: rgba(255, 255, 255, 0.1);
		color: var(--text);
		outline: none;
	}

	.updater-error,
	.updater-empty {
		margin: 18px 0 0;
		color: var(--text-dim);
	}

	.updater-status {
		margin: 12px 0 0;
		color: #8bd0a6;
		font-size: 12px;
	}

	.updater-update {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: 12px;
		padding: 12px;
		border: 1px solid rgba(139, 208, 166, 0.28);
		border-radius: 6px;
		background: rgba(139, 208, 166, 0.08);
	}

	.updater-update p,
	.updater-update strong {
		display: block;
		margin: 0;
	}

	.updater-update p {
		margin-bottom: 3px;
		color: #8bd0a6;
		font-size: 12px;
	}

	.updater-update strong {
		color: #aee3c3;
		font-size: 13px;
	}

	.upgrade-button {
		height: 34px;
		padding: 0 12px;
		border: 1px solid rgba(139, 208, 166, 0.55);
		border-radius: 5px;
		background: rgba(139, 208, 166, 0.14);
		color: #b9eccd;
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
	}

	.upgrade-button:hover,
	.upgrade-button:focus-visible {
		border-color: #8bd0a6;
		background: rgba(139, 208, 166, 0.22);
		color: #d3f4e1;
		outline: none;
	}

	.updater-error {
		color: #f19b88;
	}

	.header-resource-links :global(.resource-hpm-logo) {
		width: 30px;
		height: 30px;
	}

	.header-resource-links :global(.resource-github-logo) {
		width: 22px;
		height: 22px;
	}

	.header-resource-links :global(svg) {
		display: block;
	}

	@media (max-width: 760px) {
		.app-header {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 12px;
		}

		.app-nav {
			grid-column: 1 / -1;
			grid-row: 2;
			width: 100%;
			justify-content: center;
		}
	}

	:global {
		nav a {
			padding: 8px 0;
			color: var(--text-dim);
			font-size: 12px;
			text-decoration: none;
		}

		nav a:hover,
		nav a.active {
			color: var(--text);
		}

		nav a.active {
			border-bottom: 2px solid #e46e58;
		}

		@media (max-width: 760px) {
			nav a {
				white-space: nowrap;
			}
		}
	}
</style>
