import { beforeEach, describe, expect, it } from 'vitest';
import {
	activityHistoryState,
	initializeActivityHistory,
	recordActivityEvent
} from './activity-history.svelte';

describe('shared activity history', () => {
	beforeEach(() => {
		localStorage.removeItem('hpm:activity-history');
		activityHistoryState.events = [];
		activityHistoryState.initialized = false;
		initializeActivityHistory(2);
	});

	it('keeps new events reactive and persisted with the configured retention', () => {
		recordActivityEvent(
			{ kind: 'scan', status: 'success', title: 'First scan', detail: 'Workspace' },
			2
		);
		recordActivityEvent(
			{ kind: 'plugin', status: 'success', title: 'Plugin enabled', detail: 'MOPS' },
			2
		);
		recordActivityEvent(
			{ kind: 'sync', status: 'success', title: 'Git synced', detail: 'MOPS' },
			2
		);

		expect(activityHistoryState.events.map(({ title }) => title)).toEqual([
			'Git synced',
			'Plugin enabled'
		]);
		expect(JSON.parse(localStorage.getItem('hpm:activity-history') ?? '[]')).toEqual(
			activityHistoryState.events
		);
	});

	it('restores persisted events for the shared console', () => {
		const event = {
			id: 'saved-event',
			timestamp: '2026-01-01T00:00:00.000Z',
			kind: 'config',
			status: 'success',
			title: 'Saved setting',
			detail: 'History retention'
		};
		localStorage.setItem('hpm:activity-history', JSON.stringify([event]));

		initializeActivityHistory(2);

		expect(activityHistoryState.events).toEqual([event]);
	});
});
