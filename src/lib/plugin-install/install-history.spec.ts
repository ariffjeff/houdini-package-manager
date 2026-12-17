import { describe, expect, it } from 'vitest';
import type { ActivityEvent } from '#lib/activity/types.ts';
import { parseActivityEvents } from '#lib/activity/activity-history.ts';
import type { InstallJob } from './install-jobs.svelte';
import { deriveInstallHistory, hasInstallRecipe } from './install-history';
import type { InstallJobRecipe } from './types';

const recipe: InstallJobRecipe = {
	plugin: {
		id: 'github:example/demo',
		name: 'Demo Plugin',
		repositoryUrl: 'https://github.com/example/demo',
		packageFile: 'config/Demo.json'
	},
	selection: {
		packageFile: 'config/Demo.json',
		version: 'v1.4.2',
		resolvedCommit: '1111111111111111111111111111111111111111',
		resolvedPath: 'C:/HPM/plugins/demo/versions/1111111111111111111111111111111111111111',
		installIds: ['houdini:21.0'],
		destinationPath: 'C:/HPM/plugins/demo',
		includeHpmMetadata: true,
		generatedConfigText: '{"hpath":"C:/HPM/plugins/demo"}',
		correctedConfigText: '{"hpath":"$DEMO"}'
	},
	options: { openInstalledFolder: true, openInstalledConfig: false },
	installs: [{ id: 'houdini:21.0', label: 'Houdini 21.0' }],
	identity: {
		repositoryUrl: 'https://github.com/example/demo',
		packageFile: 'config/Demo.json'
	}
};

const successEvent: ActivityEvent = {
	id: 'install-event-1',
	timestamp: '2026-10-04T11:00:00.000Z',
	kind: 'install',
	status: 'success',
	title: 'Installed Demo Plugin',
	detail: 'Installation finished.',
	install: {
		jobId: 'install-job-1',
		startedAt: '2026-10-04T10:00:00.000Z',
		installLabels: ['Houdini 21.0'],
		message: 'Installed successfully.',
		recipe
	}
};

function makeJob(overrides: Partial<InstallJob> = {}): InstallJob {
	return {
		id: 'install-job-1',
		pluginId: 'github:example/demo',
		pluginName: 'Demo Plugin',
		version: 'v1.4.2',
		resolvedCommit: '1111111111111111111111111111111111111111',
		resolvedPath: 'C:/HPM/plugins/demo/versions/1111111111111111111111111111111111111111',
		installIds: ['houdini:21.0'],
		destinationPath: 'C:/HPM/plugins/demo',
		installLabels: ['Houdini 21.0'],
		status: 'success',
		stage: 'complete',
		message: 'Transient success message.',
		startedAt: '2026-10-04T10:00:00.000Z',
		finishedAt: '2026-10-04T10:59:59.000Z',
		recipe,
		...overrides
	};
}

describe('install history derivation', () => {
	it('restores terminal history from persisted install events and keeps only stored details', () => {
		const legacyEvent: ActivityEvent = {
			id: 'legacy-install',
			timestamp: '2026-10-03T11:00:00.000Z',
			kind: 'install',
			status: 'error',
			title: 'Installation failed for Legacy Plugin',
			detail: 'The old installer failed.'
		};

		const persistedEvents = parseActivityEvents(JSON.stringify([successEvent, legacyEvent]), 10);
		const history = deriveInstallHistory([], persistedEvents);

		expect(history.working).toEqual([]);
		expect(history.terminal).toHaveLength(2);
		expect(history.terminal[0]).toMatchObject({
			id: 'install-job-1',
			pluginId: 'github:example/demo',
			pluginName: 'Demo Plugin',
			version: 'v1.4.2',
			resolvedCommit: '1111111111111111111111111111111111111111',
			resolvedPath: 'C:/HPM/plugins/demo/versions/1111111111111111111111111111111111111111',
			installIds: ['houdini:21.0'],
			destinationPath: 'C:/HPM/plugins/demo',
			installLabels: ['Houdini 21.0'],
			message: 'Installed successfully.',
			startedAt: '2026-10-04T10:00:00.000Z',
			finishedAt: '2026-10-04T11:00:00.000Z'
		});
		expect(history.terminal[1]).toMatchObject({
			id: 'activity:legacy-install',
			pluginName: 'Legacy Plugin',
			status: 'error',
			message: 'The old installer failed.',
			finishedAt: '2026-10-03T11:00:00.000Z'
		});
		expect(history.terminal[1].version).toBeUndefined();
		expect(history.terminal[1].startedAt).toBeUndefined();
		expect(hasInstallRecipe(history.terminal[0])).toBe(true);
		expect(hasInstallRecipe(history.terminal[1])).toBe(false);
	});

	it('merges a matching transient job once and prefers its richer live details', () => {
		const history = deriveInstallHistory([makeJob()], [successEvent]);

		expect(history.terminal).toHaveLength(1);
		expect(history.terminal[0]).toMatchObject({
			message: 'Transient success message.',
			finishedAt: '2026-10-04T10:59:59.000Z',
			recipe
		});
	});

	it('fills missing transient details from its persisted event', () => {
		const job = makeJob({
			pluginName: '',
			version: '',
			installIds: [],
			destinationPath: '',
			installLabels: [],
			message: '',
			startedAt: ''
		});
		const [historyItem] = deriveInstallHistory([job], [successEvent]).terminal;

		expect(historyItem).toMatchObject({
			pluginName: 'Demo Plugin',
			version: 'v1.4.2',
			installIds: ['houdini:21.0'],
			destinationPath: 'C:/HPM/plugins/demo',
			installLabels: ['Houdini 21.0'],
			message: 'Installed successfully.',
			startedAt: '2026-10-04T10:00:00.000Z',
			finishedAt: '2026-10-04T10:59:59.000Z'
		});
	});

	it('keeps working jobs separate from terminal records', () => {
		const working = makeJob({
			id: 'working-job',
			status: 'working',
			stage: 'installing',
			finishedAt: undefined
		});
		const history = deriveInstallHistory([working], [successEvent]);

		expect(history.working).toEqual([working]);
		expect(history.terminal).toHaveLength(1);
		expect(history.terminal[0].id).toBe('install-job-1');
	});

	it('requires complete recipe metadata before enabling retry or folder actions', () => {
		const [persisted] = deriveInstallHistory([], [successEvent]).terminal;
		const [legacy] = deriveInstallHistory(
			[],
			[
				{
					id: 'legacy',
					timestamp: '2026-10-03T11:00:00.000Z',
					kind: 'install',
					status: 'success',
					title: 'Installed Legacy Plugin',
					detail: 'Legacy install'
				}
			]
		).terminal;
		const incomplete = {
			...persisted,
			recipe: { ...recipe, selection: { ...recipe.selection, installIds: [] } }
		};

		expect(hasInstallRecipe(persisted)).toBe(true);
		expect(hasInstallRecipe(legacy)).toBe(false);
		expect(hasInstallRecipe(incomplete)).toBe(false);
	});

	it('migrates persisted recipes containing both identities, preferring repositoryUrl', () => {
		const legacyRecipe = {
			...recipe,
			identity: {
				pluginId: 'legacy-plugin-id',
				repositoryUrl: 'https://github.com/example/demo',
				packageFile: 'config/Demo.json'
			}
		} as unknown as InstallJobRecipe;
		const persistedEvents = parseActivityEvents(
			JSON.stringify([
				{
					...successEvent,
					install: { ...successEvent.install, recipe: legacyRecipe }
				}
			]),
			10
		);
		const [persisted] = persistedEvents;
		const migratedIdentity = persisted.install?.recipe?.identity;

		expect(migratedIdentity).toEqual({
			repositoryUrl: 'https://github.com/example/demo',
			packageFile: 'config/Demo.json'
		});
		expect(migratedIdentity).not.toHaveProperty('pluginId');
		expect(hasInstallRecipe(deriveInstallHistory([], persistedEvents).terminal[0])).toBe(true);
	});
});
