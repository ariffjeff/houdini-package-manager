import { afterEach, describe, expect, it } from 'vitest';
import type { HoudiniDiscoveryResponse } from './houdini/types';
import {
	initializeLibraryViewPreference,
	libraryNavigationState,
	migrateNavigationState,
	persistMigrateNavigationState,
	readLibraryDiscoveryCache,
	resetLibraryDiscoveryCache,
	resetMigrateNavigationState,
	setLibraryDiscoveryCache
} from './library-state.svelte';

const response = {
	installs: [],
	plugins: [],
	targets: [],
	scannedAt: '2026-10-04T00:00:00.000Z',
	stageScannedAt: { installs: null, plugins: null, git: null },
	gitSyncedAt: null,
	gitSyncedPluginIds: [],
	persistedAt: null,
	source: 'live',
	diagnostics: []
} as HoudiniDiscoveryResponse;

afterEach(() => {
	resetLibraryDiscoveryCache();
	resetMigrateNavigationState();
	libraryNavigationState.view = 'map';
});

describe('library discovery cache', () => {
	it('reads the latest response after setting it', () => {
		expect(readLibraryDiscoveryCache()).toBeNull();

		setLibraryDiscoveryCache(response);

		expect(readLibraryDiscoveryCache()).toBe(response);
	});

	it('replaces an existing response', () => {
		const nextResponse = { ...response, scannedAt: '2026-10-04T00:01:00.000Z' };
		setLibraryDiscoveryCache(response);

		setLibraryDiscoveryCache(nextResponse);

		expect(readLibraryDiscoveryCache()).toBe(nextResponse);
	});

	it('resets the response without persistent storage', () => {
		setLibraryDiscoveryCache(response);

		resetLibraryDiscoveryCache();

		expect(readLibraryDiscoveryCache()).toBeNull();
	});
});

describe('library view preference initialization', () => {
	it('applies the saved default once without overriding a later live view switch', () => {
		const tablePreference = {
			getItem: () => 'table'
		};
		const mapPreference = {
			getItem: () => 'map'
		};

		initializeLibraryViewPreference(tablePreference);

		expect(libraryNavigationState.view).toBe('table');

		libraryNavigationState.view = 'map';
		initializeLibraryViewPreference(mapPreference);

		expect(libraryNavigationState.view).toBe('map');
	});
});

describe('migrate navigation persistence', () => {
	it('creates a localStorage object and restores migrate selections', () => {
		migrateNavigationState.browseMode = 'plugins-first';
		migrateNavigationState.selectedPluginIds = ['package:mops'];
		migrateNavigationState.activePluginId = 'package:mops';
		migrateNavigationState.pluginQuery = 'MOPS';
		migrateNavigationState.showEnabledOnly = true;
		migrateNavigationState.previewHeight = 260;
		let stored = '';
		persistMigrateNavigationState(undefined, {
			setItem: (_key, value) => {
				stored = value;
			}
		});

		expect(stored).not.toBe('');
		expect(JSON.parse(stored)).toMatchObject({
			browseMode: 'plugins-first',
			selectedPluginIds: ['package:mops'],
			activePluginId: 'package:mops',
			pluginQuery: 'MOPS',
			showEnabledOnly: true,
			previewHeight: 260
		});
	});
});
