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
