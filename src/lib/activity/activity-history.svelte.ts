import { browser } from '$app/environment';
import { SvelteDate } from 'svelte/reactivity';
import { limitActivityEvents, readActivityEvents, writeActivityEvents } from './activity-history';
import type { ActivityEvent } from './types';

export const activityHistoryState = $state({
	events: [] as ActivityEvent[],
	initialized: false
});

let activitySequence = 0;

export function initializeActivityHistory(retention: number) {
	if (!browser) return;

	try {
		activityHistoryState.events = readActivityEvents(localStorage, retention);
	} catch {
		activityHistoryState.events = [];
	}

	activityHistoryState.initialized = true;
}

export function trimActivityHistory(retention: number) {
	activityHistoryState.events = limitActivityEvents(activityHistoryState.events, retention);
}

export function recordActivityEvent(
	event: Omit<ActivityEvent, 'id' | 'timestamp'>,
	retention: number
) {
	if (!browser) return;
	if (!activityHistoryState.initialized) initializeActivityHistory(retention);

	if (retention <= 0) {
		activityHistoryState.events = [];
	} else {
		const timestamp = new SvelteDate().toISOString();
		activityHistoryState.events = limitActivityEvents(
			[
				{ ...event, id: `${timestamp}-${activitySequence++}`, timestamp },
				...activityHistoryState.events
			],
			retention
		);
	}

	try {
		writeActivityEvents(localStorage, activityHistoryState.events, retention);
	} catch {
		// Activity recording should not interrupt the action that produced it.
	}
}
