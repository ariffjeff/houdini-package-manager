import { HPM_STORAGE_KEYS } from './local-storage';

export type LibraryViewMode = 'map' | 'table';

export const DEFAULT_LIBRARY_VIEW: LibraryViewMode = 'map';

export function readDefaultLibraryView(storage: Pick<Storage, 'getItem'>): LibraryViewMode {
	try {
		const stored = storage.getItem(HPM_STORAGE_KEYS.defaultLibraryView);
		return stored === 'table' ? 'table' : DEFAULT_LIBRARY_VIEW;
	} catch {
		return DEFAULT_LIBRARY_VIEW;
	}
}

export function persistDefaultLibraryView(
	storage: Pick<Storage, 'setItem'>,
	view: LibraryViewMode
): LibraryViewMode {
	try {
		storage.setItem(HPM_STORAGE_KEYS.defaultLibraryView, view);
	} catch {
		// Settings remain usable when browser storage is unavailable.
	}

	return view;
}
