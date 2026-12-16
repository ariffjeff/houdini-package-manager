import type { HoudiniDiscoveryResponse } from './houdini/types';
import { readDefaultLibraryView } from './settings/library-view-settings';
import type { LibraryViewMode } from './settings/library-view-settings';

export type { LibraryViewMode } from './settings/library-view-settings';

export const libraryNavigationState = $state({
	view: 'map' as LibraryViewMode,
	searchQuery: '',
	selectedNodeId: null as string | null,
	connectionFilterNodeId: null as string | null,
	focusNodeId: null as string | null
});

type MigrateNavigationState = {
	browseMode: 'sources-first' | 'plugins-first';
	selectedPluginIds: string[];
	selectedSourceInstallIds: Record<string, string>;
	selectedDestinationInstallIds: string[];
	activePluginId: string;
	pluginDestinationInstallIds: Record<string, string[]>;
	pluginModes: Record<string, 'copy' | 'move'>;
	sourceInstallFilterIds: string[] | null;
	pluginQuery: string;
	showEnabledOnly: boolean;
	previewPluginId: string;
	previewInstallId: string;
	previewHeight: number;
	migrationState: 'idle' | 'working' | 'success' | 'error';
	migrationMessage: string;
};

const migrateNavigationStorageKey = 'hpm:migrate-navigation';

function defaultMigrateNavigationState(): MigrateNavigationState {
	return {
		browseMode: 'sources-first',
		selectedPluginIds: [],
		selectedSourceInstallIds: {},
		selectedDestinationInstallIds: [],
		activePluginId: '',
		pluginDestinationInstallIds: {},
		pluginModes: {},
		sourceInstallFilterIds: null,
		pluginQuery: '',
		showEnabledOnly: false,
		previewPluginId: '',
		previewInstallId: '',
		previewHeight: 190,
		migrationState: 'idle',
		migrationMessage: ''
	};
}

function readMigrateNavigationState(): MigrateNavigationState {
	const fallback = defaultMigrateNavigationState();
	if (typeof window === 'undefined') return fallback;
	try {
		const stored = window.localStorage.getItem(migrateNavigationStorageKey);
		if (!stored) return fallback;
		const parsed = JSON.parse(stored) as Partial<MigrateNavigationState>;
		return { ...fallback, ...parsed };
	} catch {
		return fallback;
	}
}

export const migrateNavigationState = $state(readMigrateNavigationState());

export function persistMigrateNavigationState(
	snapshot: MigrateNavigationState = migrateNavigationState,
	storage?: Pick<Storage, 'setItem'>
): void {
	try {
		const target = storage ?? (typeof window === 'undefined' ? null : window.localStorage);
		target?.setItem(migrateNavigationStorageKey, JSON.stringify(snapshot));
	} catch {
		// Migration state persistence should not interrupt navigation.
	}
}

export function resetMigrateNavigationState(): void {
	migrateNavigationState.browseMode = 'sources-first';
	migrateNavigationState.selectedPluginIds = [];
	migrateNavigationState.selectedSourceInstallIds = {};
	migrateNavigationState.selectedDestinationInstallIds = [];
	migrateNavigationState.activePluginId = '';
	migrateNavigationState.pluginDestinationInstallIds = {};
	migrateNavigationState.pluginModes = {};
	migrateNavigationState.sourceInstallFilterIds = null;
	migrateNavigationState.pluginQuery = '';
	migrateNavigationState.showEnabledOnly = false;
	migrateNavigationState.previewPluginId = '';
	migrateNavigationState.previewInstallId = '';
	migrateNavigationState.previewHeight = 190;
	migrateNavigationState.migrationState = 'idle';
	migrateNavigationState.migrationMessage = '';
	if (typeof window !== 'undefined') {
		window.localStorage.removeItem(migrateNavigationStorageKey);
	}
}

let libraryDiscoveryCache = $state.raw<HoudiniDiscoveryResponse | null>(null);
let libraryViewPreferenceInitialized = false;

export function initializeLibraryViewPreference(storage: Pick<Storage, 'getItem'>): void {
	if (libraryViewPreferenceInitialized) return;

	libraryNavigationState.view = readDefaultLibraryView(storage);
	libraryViewPreferenceInitialized = true;
}

export function readLibraryDiscoveryCache(): HoudiniDiscoveryResponse | null {
	return libraryDiscoveryCache;
}

export function setLibraryDiscoveryCache(response: HoudiniDiscoveryResponse): void {
	libraryDiscoveryCache = response;
}

export function resetLibraryDiscoveryCache(): void {
	libraryDiscoveryCache = null;
}
