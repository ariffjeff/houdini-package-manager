import { describe, expect, it, vi } from 'vitest';
import {
	cancelDiscoveryInstall,
	clearConfigureDraft,
	clearResolvedRepositories,
	isPluginCatalogFresh,
	pluginCatalogFreshnessMs,
	persistConfigureDraft,
	pluginDiscoveryState,
	readConfigureDraft,
	setDiscoveryInstallController
} from './discovery-state.svelte';

describe('plugin discovery state', () => {
	it('clears stale configure drafts before loading a config afresh', () => {
		const storage = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => storage.set(key, value),
			removeItem: (key: string) => storage.delete(key)
		});
		const key = 'edit:package:demo::install:21.0::demo.json';
		persistConfigureDraft(key, {
			draft: {
				packageFile: 'demo.json',
				version: 'v1.0.0',
				selectedInstallIds: ['install:21.0'],
				destinationChoice: 'custom',
				customDestination: 'C:/stale',
				manifestText: '{"hpath":"C:/stale"}',
				manifestTextInitial: '{"hpath":"C:/initial"}',
				openInstalledFolder: false,
				openInstalledConfig: false
			},
			manifestEditMode: 'manual',
			includeHpmMetadata: false,
			hpmMetadataChanged: true,
			manifestDestination: 'C:/initial',
			manifestFixState: {
				applyJsonSyntaxFix: false,
				jsonSyntaxFixText: '',
				applyAddPathFix: false,
				applySourcePathFix: false,
				sourcePathFixPath: '',
				applyPathAliasFix: false,
				applyPathAliasLocationFix: false,
				migrateLegacyPath: false,
				legacyPathAlias: 'hpath'
			}
		});
		expect(readConfigureDraft(key)?.draft.customDestination).toBe('C:/stale');

		clearConfigureDraft(key);

		expect(readConfigureDraft(key)).toBeNull();
		vi.unstubAllGlobals();
	});

	it('treats the catalog as fresh only within the freshness window', () => {
		const now = 10_000;
		pluginDiscoveryState.catalogUpdatedAt = now;

		expect(isPluginCatalogFresh(now + pluginCatalogFreshnessMs - 1)).toBe(true);
		expect(isPluginCatalogFresh(now + pluginCatalogFreshnessMs)).toBe(false);

		pluginDiscoveryState.catalogUpdatedAt = null;
	});

	it('clears resolved candidates without persistent storage', () => {
		pluginDiscoveryState.results = [{ input: 'https://github.com/example/toolkit' }];
		pluginDiscoveryState.resolveError = 'previous error';
		pluginDiscoveryState.resolveState = 'error';

		clearResolvedRepositories();

		expect(pluginDiscoveryState.results).toEqual([]);
		expect(pluginDiscoveryState.resolveError).toBe('');
		expect(pluginDiscoveryState.resolveState).toBe('idle');
	});

	it('keeps install operation state and cancellation ownership across consumers', () => {
		const controller = new AbortController();
		pluginDiscoveryState.installDialogOpen = true;
		pluginDiscoveryState.installState = 'working';
		pluginDiscoveryState.installMessage = '';
		setDiscoveryInstallController(controller);

		expect(pluginDiscoveryState.installState).toBe('working');
		expect(pluginDiscoveryState.installDialogOpen).toBe(true);

		cancelDiscoveryInstall();

		expect(controller.signal.aborted).toBe(true);
		pluginDiscoveryState.installState = 'idle';
		pluginDiscoveryState.installMessage = 'Installation cancelled.';
		setDiscoveryInstallController(null);

		expect(pluginDiscoveryState.installState).toBe('idle');
		expect(pluginDiscoveryState.installMessage).toBe('Installation cancelled.');
	});
});
