<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { BookOpen, X } from '@lucide/svelte';
	import GithubLogo from '#lib/assets/GithubLogo.svelte';
	import HpmLogo from '#lib/assets/HpmLogo.svelte';
	import { openSettingsDialog, settingsDialogState } from '#lib/settings/settings-dialog.svelte.ts';
	import {
		CURRENT_HPM_VERSION,
		fetchHpmReleases,
		HPM_UPDATER_STATE_STORAGE_KEY,
		isHpmUpdateAvailable,
		isHpmRelease,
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
	let releaseQuery = $state('');
	let releaseChannel = $state<'all' | 'stable'>('stable');
	let lastCheckedAt = $state<Date | null>(null);
	let selectedRelease = $derived(
		releases.find((release) => release.id === selectedReleaseId) ?? releases[0] ?? null
	);
	let latestReleaseInstalled = $derived(
		updateCheckComplete && isHpmVersionLatest(CURRENT_HPM_VERSION, releases[0]?.tag_name)
	);
	let newerReleaseAvailable = $derived(
		updateCheckComplete && isHpmUpdateAvailable(CURRENT_HPM_VERSION, releases[0]?.tag_name)
	);
	let filteredReleases = $derived(
		releases.filter((release) => {
			const matchesChannel =
				releaseChannel === 'all' || (releaseChannel === 'stable' && !release.prerelease);
			const query = releaseQuery.trim().toLowerCase();
			const matchesQuery =
				!query ||
				release.tag_name.toLowerCase().includes(query) ||
				(release.name?.toLowerCase().includes(query) ?? false);
			return matchesChannel && matchesQuery;
		})
	);
	let isSelectedInstalled = $derived(
		selectedRelease ? isHpmVersionLatest(CURRENT_HPM_VERSION, selectedRelease.tag_name) : false
	);
	let isSelectedNewer = $derived(
		selectedRelease ? isHpmUpdateAvailable(CURRENT_HPM_VERSION, selectedRelease.tag_name) : false
	);
	let lastCheckedLabel = $derived(
		lastCheckedAt
			? `${formatDatePart(lastCheckedAt)} · ${lastCheckedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
			: 'Never'
	);

	onMount(() => {
		try {
			const raw = localStorage.getItem(HPM_UPDATER_STATE_STORAGE_KEY);
			if (!raw) return;
			const cached = JSON.parse(raw) as {
				releases?: unknown;
				selectedReleaseId?: unknown;
				releaseChannel?: unknown;
				releaseQuery?: unknown;
				lastCheckedAt?: unknown;
			};
			const cachedReleases = Array.isArray(cached.releases)
				? cached.releases.filter(isHpmRelease)
				: [];
			if (cachedReleases.length === 0) return;
			releases = cachedReleases;
			updateCheckComplete = true;
			if (
				typeof cached.selectedReleaseId === 'number' &&
				cachedReleases.some((release) => release.id === cached.selectedReleaseId)
			) {
				selectedReleaseId = cached.selectedReleaseId;
			} else {
				selectedReleaseId = cachedReleases[0].id;
			}
			if (cached.releaseChannel === 'stable' || cached.releaseChannel === 'all') {
				releaseChannel = cached.releaseChannel;
			}
			if (typeof cached.releaseQuery === 'string') releaseQuery = cached.releaseQuery;
			if (typeof cached.lastCheckedAt === 'string') {
				const restoredDate = new Date(cached.lastCheckedAt);
				if (!Number.isNaN(restoredDate.getTime())) lastCheckedAt = restoredDate;
			}
		} catch {
			// Ignore malformed updater cache data.
		}
	});

	function persistUpdaterState() {
		try {
			localStorage.setItem(
				HPM_UPDATER_STATE_STORAGE_KEY,
				JSON.stringify({
					releases,
					selectedReleaseId,
					releaseChannel,
					releaseQuery,
					lastCheckedAt: lastCheckedAt?.toISOString() ?? null
				})
			);
		} catch {
			// The updater remains usable when browser storage is unavailable.
		}
	}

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
			lastCheckedAt = new Date();
			persistUpdaterState();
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

	function installSelectedRelease(release: HpmRelease) {
		const preferredAsset =
			release.assets?.find((asset) => /\.(zip|tar\.gz|exe|dmg|pkg)$/i.test(asset.name)) ??
			release.assets?.[0];
		openSelectedRelease(preferredAsset?.browser_download_url || release.html_url);
	}

	function formatReleaseDate(value: string | null) {
		if (!value) return 'Publication date unavailable';
		return formatDatePart(new Date(value));
	}

	function formatDatePart(value: Date) {
		const day = String(value.getDate()).padStart(2, '0');
		const month = value.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
		const year = value.getFullYear();
		return `${day} ${month} ${year}`;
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
				<section class="updater-toolbar" aria-label="Release check">
					<div class="last-checked">
						<span>Last checked</span>
						<strong>{lastCheckedLabel}</strong>
					</div>
					<div class="check-controls">
						{#if updateCheckComplete || updaterLoading || updaterError}
							<button
								type="button"
								class="check-button"
								onclick={() => void refreshReleases()}
								disabled={updaterLoading}
							>
								{updaterLoading ? 'Checking...' : 'Check for updates'}
							</button>
						{/if}
					</div>
				</section>

				{#if updaterLoading}
					<div class="updater-state updater-loading" role="status">
						<div class="loading-spinner"></div>
						<div>
							<strong>Checking GitHub releases</strong>
							<p>Fetching available HPM versions...</p>
						</div>
					</div>
				{:else if updaterError}
					<div class="updater-state updater-error" role="alert">
						<div>
							<strong>Update check failed</strong>
							<p>{updaterError}</p>
						</div>
						<button type="button" class="retry-button" onclick={() => void refreshReleases()}>
							Try again
						</button>
					</div>
				{:else if !updateCheckComplete}
					<div class="updater-ready">
						<button
							type="button"
							class="initial-check-button"
							onclick={() => void refreshReleases()}
						>
							Check for updates
						</button>
					</div>
				{:else if latestReleaseInstalled}
					<div class="updater-state updater-current" role="status">
						<div class="status-marker">✓</div>
						<div>
							<strong>Latest version installed</strong>
							<p>You're running {releases[0]?.tag_name ?? `v${CURRENT_HPM_VERSION}`}.</p>
						</div>
					</div>
				{:else if newerReleaseAvailable && releases[0]}
					<div class="updater-state updater-update" role="status">
						<div class="status-marker">↑</div>
						<div>
							<strong>Newer release available</strong>
							<p>{releases[0].tag_name} is newer than your installed v{CURRENT_HPM_VERSION}.</p>
						</div>
						<button
							type="button"
							class="upgrade-button"
							onclick={() => installSelectedRelease(releases[0])}
						>
							Upgrade
						</button>
					</div>
				{/if}

				{#if updateCheckComplete && !updaterError}
					<div class="release-browser">
						<aside class="version-picker">
							<div class="picker-heading">
								<label for="release-query">Versions</label>
								<span>{filteredReleases.length}</span>
							</div>
							<input
								id="release-query"
								class="release-search"
								type="search"
								placeholder="Search versions"
								bind:value={releaseQuery}
								oninput={persistUpdaterState}
							/>
							<div class="channel-picker" aria-label="Release channel">
								<button
									type="button"
									class={{ active: releaseChannel === 'stable' }}
									onclick={() => {
										releaseChannel = 'stable';
										persistUpdaterState();
									}}>Stable</button
								>
								<button
									type="button"
									class={{ active: releaseChannel === 'all' }}
									onclick={() => {
										releaseChannel = 'all';
										persistUpdaterState();
									}}>All</button
								>
							</div>
							<div class="release-list" aria-label="Available releases">
								{#each filteredReleases as release (release.id)}
									<button
										type="button"
										class={['release-row', { selected: release.id === selectedReleaseId }]}
										onclick={() => {
											selectedReleaseId = release.id;
											persistUpdaterState();
										}}
									>
										<div>
											<strong>{release.tag_name}</strong>
											<span>{formatReleaseDate(release.published_at)}</span>
										</div>
										<div class="release-badges">
											{#if release.id === releases[0]?.id}<span class="badge latest">Latest</span
												>{/if}
											{#if isHpmVersionLatest(CURRENT_HPM_VERSION, release.tag_name)}
												<span class="badge installed">Installed</span>
											{:else if release.prerelease}
												<span class="badge prerelease">Pre-release</span>
											{/if}
										</div>
									</button>
								{:else}
									<p class="picker-empty">No matching releases.</p>
								{/each}
							</div>
						</aside>

						{#if selectedRelease}
							<section class="release-details" aria-live="polite">
								<div class="release-title-row">
									<div>
										<p class="release-kicker">
											{selectedRelease.prerelease ? 'Pre-release' : 'Stable release'}
										</p>
										<h3>{selectedRelease.name || selectedRelease.tag_name}</h3>
									</div>
									<button
										type="button"
										class="open-release-button"
										aria-label="Open release on GitHub"
										title="Open release on GitHub"
										onclick={() => openSelectedRelease(selectedRelease?.html_url ?? '')}
									>
										<GithubLogo
											class="release-github-logo"
											color="currentColor"
											aria-hidden="true"
										/>
									</button>
								</div>
								<div class="release-meta">
									<span>{selectedRelease.tag_name}</span>
									<span>{formatReleaseDate(selectedRelease.published_at)}</span>
								</div>
								{#if isSelectedInstalled}
									<p class="selection-status installed">This release is currently installed.</p>
								{:else if isSelectedNewer}
									<p class="selection-status newer">A newer release is available.</p>
								{:else}
									<p class="selection-status older">This is an older release.</p>
								{/if}
								{#if selectedRelease.body}
									<div class="release-notes">
										<h4>Release notes</h4>
										<p>{selectedRelease.body.slice(0, 1000)}</p>
									</div>
								{/if}
								{#if selectedRelease.assets?.length}
									<div class="release-assets">
										<h4>Download assets</h4>
										{#each selectedRelease.assets as asset (asset.browser_download_url)}
											<button
												type="button"
												onclick={() => openSelectedRelease(asset.browser_download_url)}
											>
												<span>{asset.name}</span>
												<span>Download</span>
											</button>
										{/each}
									</div>
								{/if}
								<div class="release-actions">
									<button
										type="button"
										class="install-release-button"
										onclick={() => installSelectedRelease(selectedRelease)}
									>
										{isSelectedInstalled ? 'Reinstall' : isSelectedNewer ? 'Upgrade to' : 'Install'}
										{selectedRelease.tag_name}
									</button>
								</div>
							</section>
						{/if}
					</div>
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
		padding: 20px;
		background: rgba(4, 8, 9, 0.72);
		backdrop-filter: blur(8px);
	}

	.updater-dialog {
		position: relative;
		left: auto;
		right: auto;
		width: min(760px, calc(100vw - 40px));
		height: min(680px, calc(100dvh - 40px));
		max-height: calc(100dvh - 40px);
		overflow: hidden;
		margin: 0;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 12px;
		background: #101719;
		color: var(--text);
		font-size: 14px;
		box-shadow: 0 28px 100px rgba(0, 0, 0, 0.68);
	}

	.updater-header,
	.updater-body {
		padding: 22px 24px;
	}

	.updater-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		border-bottom: 1px solid var(--line);
		background: linear-gradient(135deg, rgba(255, 255, 255, 0.025), transparent);
	}

	.updater-eyebrow {
		margin: 0 0 4px;
		color: var(--text-dim);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}

	.updater-header h2,
	.release-details h3 {
		margin: 0;
	}

	.updater-close {
		display: inline-grid;
		width: 36px;
		height: 36px;
		flex: 0 0 36px;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 7px;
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

	.updater-body {
		height: calc(100% - 86px);
		overflow-y: auto;
	}

	.updater-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		margin-bottom: 14px;
	}

	.check-controls {
		display: flex;
		align-items: center;
	}

	.last-checked {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.last-checked span {
		color: var(--text-dim);
		font-size: 12px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.last-checked strong {
		color: var(--text-muted);
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
		font-weight: 500;
	}

	.check-controls {
		gap: 10px;
	}

	.check-button,
	.retry-button,
	.upgrade-button,
	.install-release-button {
		height: 38px;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.055);
		color: var(--text);
		font-size: 12px;
		font-weight: 650;
		cursor: pointer;
	}

	.check-button,
	.retry-button,
	.upgrade-button,
	.install-release-button {
		padding: 0 12px;
	}

	.check-button:hover,
	.check-button:focus-visible,
	.retry-button:hover,
	.retry-button:focus-visible {
		border-color: rgba(255, 255, 255, 0.22);
		background: rgba(255, 255, 255, 0.09);
		outline: none;
	}

	.check-button:disabled {
		cursor: wait;
		opacity: 0.65;
	}

	.updater-state {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 68px;
		margin-bottom: 14px;
		padding: 13px 14px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.025);
	}

	.updater-state strong,
	.updater-state p {
		display: block;
		margin: 0;
	}

	.updater-state p {
		margin-top: 3px;
		color: var(--text-dim);
		font-size: 12px;
	}

	.updater-current,
	.updater-update {
		border-color: rgba(139, 208, 166, 0.28);
		background: rgba(139, 208, 166, 0.075);
	}

	.updater-current strong,
	.updater-update strong {
		color: #bde7ce;
	}

	.status-marker {
		display: grid;
		width: 34px;
		height: 34px;
		flex: 0 0 34px;
		place-items: center;
		border: 1px solid rgba(139, 208, 166, 0.42);
		border-radius: 50%;
		background: rgba(139, 208, 166, 0.12);
		color: #aee3c3;
		font-weight: 800;
	}

	.updater-update .upgrade-button {
		margin-left: auto;
	}

	.updater-error {
		justify-content: space-between;
		border-color: rgba(241, 155, 136, 0.28);
		background: rgba(241, 155, 136, 0.07);
	}

	.updater-error strong {
		color: #f19b88;
	}

	.loading-spinner {
		width: 30px;
		height: 30px;
		flex: 0 0 30px;
		border: 2px solid var(--line);
		border-top-color: var(--text);
		border-radius: 50%;
		animation: updater-spin 0.8s linear infinite;
	}

	@keyframes updater-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.updater-ready {
		height: calc(100% - 52px);
		display: grid;
		place-items: center;
	}

	.initial-check-button {
		min-width: 220px;
		height: 52px;
		padding: 0 22px;
		border: 1px solid rgba(139, 208, 166, 0.62);
		border-radius: 8px;
		background: rgba(139, 208, 166, 0.14);
		color: #c7efd7;
		font-size: 14px;
		font-weight: 700;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22);
		cursor: pointer;
	}

	.initial-check-button:hover,
	.initial-check-button:focus-visible {
		border-color: #8bd0a6;
		background: rgba(139, 208, 166, 0.22);
		color: #e2f7ea;
		box-shadow: 0 12px 34px rgba(139, 208, 166, 0.08);
		outline: none;
	}

	.release-browser {
		display: grid;
		grid-template-columns: 220px minmax(0, 1fr);
		height: 440px;
		min-height: 360px;
		overflow: hidden;
		border: 1px solid var(--line);
		border-radius: 9px;
	}

	.version-picker {
		display: flex;
		min-height: 0;
		flex-direction: column;
		overflow: hidden;
		border-right: 1px solid var(--line);
		background: rgba(255, 255, 255, 0.018);
	}

	.picker-heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 12px 8px;
	}

	.picker-heading label {
		color: var(--text-dim);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.picker-heading span {
		min-width: 24px;
		padding: 2px 6px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.06);
		color: var(--text-dim);
		font-size: 12px;
		text-align: center;
	}

	.release-search {
		height: 36px;
		margin: 0 12px 8px;
		padding: 0 10px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: #0b1314;
		color: var(--text);
		font-size: 12px;
	}

	.release-search:focus {
		border-color: rgba(255, 255, 255, 0.22);
		outline: none;
	}

	.channel-picker {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 3px;
		margin: 0 12px 8px;
		padding: 3px;
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.035);
	}

	.channel-picker button {
		height: 28px;
		padding: 0 5px;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--text-dim);
		font-size: 12px;
		cursor: pointer;
	}

	.channel-picker button.active {
		background: #1b2729;
		color: var(--text);
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.24);
	}

	.release-list {
		min-height: 0;
		flex: 1;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0 6px 8px;
		scrollbar-gutter: stable;
	}

	.release-row {
		display: flex;
		width: 100%;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
		margin: 2px 0;
		padding: 9px 8px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--text);
		text-align: left;
		cursor: pointer;
	}

	.release-row:hover {
		background: rgba(255, 255, 255, 0.035);
	}

	.release-row.selected {
		border-color: rgba(255, 255, 255, 0.13);
		background: rgba(255, 255, 255, 0.065);
	}

	.release-row strong,
	.release-row span {
		display: block;
	}

	.release-row strong {
		font-family: 'Cascadia Code', 'Courier New', monospace;
		font-size: 12px;
	}

	.release-row > div > span {
		margin-top: 4px;
		color: var(--text-dim);
		font-size: 12px;
	}

	.release-badges {
		display: flex;
		align-items: flex-end;
		flex-direction: column;
		gap: 4px;
	}

	.badge {
		width: fit-content;
		padding: 2px 5px;
		border-radius: 999px;
		font-size: 12px;
	}

	.badge.latest {
		background: rgba(139, 208, 166, 0.12);
		color: #aee3c3;
	}

	.badge.installed {
		background: rgba(255, 255, 255, 0.08);
		color: var(--text);
	}

	.badge.prerelease {
		background: rgba(229, 170, 96, 0.12);
		color: #deb982;
	}

	.picker-empty {
		margin: 18px 8px;
		color: var(--text-dim);
		font-size: 12px;
		text-align: center;
	}

	.release-details {
		min-width: 0;
		overflow-y: auto;
		padding: 18px;
	}

	.release-title-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	.release-kicker {
		margin: 0 0 4px;
		color: var(--text-dim);
		font-size: 12px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.release-details h3 {
		font-size: 18px;
	}

	.open-release-button {
		display: inline-grid;
		width: 38px;
		height: 38px;
		flex: 0 0 38px;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.04);
		color: var(--text-muted);
		cursor: pointer;
	}

	.open-release-button :global(.release-github-logo) {
		width: 18px;
		height: 18px;
	}

	.open-release-button:hover,
	.open-release-button:focus-visible {
		border-color: rgba(255, 255, 255, 0.22);
		background: rgba(255, 255, 255, 0.09);
		color: var(--text);
		outline: none;
	}

	.release-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
		margin: 10px 0;
	}

	.release-meta span {
		padding: 4px 7px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.055);
		color: var(--text-dim);
		font-size: 12px;
	}

	.selection-status {
		margin: 0 0 12px;
		padding: 8px 10px;
		border-left: 2px solid var(--line-strong);
		font-size: 12px;
	}

	.selection-status.installed {
		border-left-color: #8bd0a6;
		color: #aee3c3;
	}

	.selection-status.newer {
		border-left-color: #8bd0a6;
		color: #aee3c3;
	}

	.selection-status.older {
		color: var(--text-dim);
	}

	.release-notes,
	.release-assets {
		margin-top: 12px;
	}

	.release-notes h4,
	.release-assets h4 {
		margin: 0 0 7px;
		color: var(--text-dim);
		font-size: 12px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.release-notes p {
		max-height: 150px;
		overflow-y: auto;
		margin: 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.55;
		white-space: pre-wrap;
	}

	.release-assets {
		display: grid;
		gap: 5px;
	}

	.release-assets button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: 36px;
		padding: 7px 9px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(255, 255, 255, 0.025);
		color: var(--text-muted);
		font-size: 12px;
		text-align: left;
		cursor: pointer;
	}

	.release-assets button:hover,
	.release-assets button:focus-visible {
		border-color: rgba(255, 255, 255, 0.18);
		background: rgba(255, 255, 255, 0.055);
		color: var(--text);
		outline: none;
	}

	.release-assets button span:last-child {
		color: #aee3c3;
		font-size: 12px;
	}

	.release-actions {
		display: flex;
		justify-content: flex-end;
		margin-top: 14px;
	}

	.upgrade-button,
	.install-release-button {
		border-color: rgba(139, 208, 166, 0.55);
		background: rgba(139, 208, 166, 0.14);
		color: #b9eccd;
	}

	.upgrade-button:hover,
	.upgrade-button:focus-visible,
	.install-release-button:hover,
	.install-release-button:focus-visible {
		border-color: #8bd0a6;
		background: rgba(139, 208, 166, 0.22);
		color: #d3f4e1;
		outline: none;
	}

	@media (max-width: 680px) {
		.updater-backdrop {
			padding: 10px;
		}

		.updater-dialog {
			width: calc(100vw - 20px);
			height: calc(100dvh - 20px);
			max-height: calc(100dvh - 20px);
		}

		.updater-header,
		.updater-body {
			padding: 16px;
		}

		.updater-toolbar {
			align-items: flex-start;
		}

		.release-browser {
			grid-template-columns: 1fr;
			height: auto;
			max-height: none;
			overflow: visible;
		}

		.version-picker {
			max-height: 230px;
			border-right: 0;
			border-bottom: 1px solid var(--line);
		}

		.release-details {
			max-height: 380px;
		}

		.updater-update {
			align-items: flex-start;
			flex-wrap: wrap;
		}

		.updater-update .upgrade-button {
			width: 100%;
			margin-left: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.loading-spinner {
			animation-duration: 1.6s;
		}
	}

	.updater-error {
		margin: 18px 0 0;
		color: var(--text-dim);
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
