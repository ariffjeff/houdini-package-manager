import { describe, expect, it } from 'vitest';
import { HPM_STORAGE_KEYS } from './local-storage';
import {
	DEFAULT_LIBRARY_VIEW,
	persistDefaultLibraryView,
	readDefaultLibraryView
} from './library-view-settings';

function createStorage(initialValues: Record<string, string> = {}) {
	const values = new Map(Object.entries(initialValues));

	return {
		values,
		getItem(key: string) {
			return values.get(key) ?? null;
		},
		setItem(key: string, value: string) {
			values.set(key, value);
		}
	};
}

describe('default library view setting', () => {
	it('defaults to Map when no valid preference is stored', () => {
		expect(readDefaultLibraryView(createStorage())).toBe(DEFAULT_LIBRARY_VIEW);
		expect(
			readDefaultLibraryView(createStorage({ [HPM_STORAGE_KEYS.defaultLibraryView]: 'invalid' }))
		).toBe(DEFAULT_LIBRARY_VIEW);
	});

	it('reads a stored Table preference', () => {
		expect(
			readDefaultLibraryView(createStorage({ [HPM_STORAGE_KEYS.defaultLibraryView]: 'table' }))
		).toBe('table');
	});

	it('persists the selected default view', () => {
		const storage = createStorage();

		expect(persistDefaultLibraryView(storage, 'table')).toBe('table');
		expect(storage.values.get(HPM_STORAGE_KEYS.defaultLibraryView)).toBe('table');
		expect(readDefaultLibraryView(storage)).toBe('table');
	});
});
