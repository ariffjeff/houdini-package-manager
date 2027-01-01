import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import {
	libraryNavigationState,
	resetLibraryDiscoveryCache,
	resetMigrateNavigationState
} from '../library-state.svelte';
import { activityHistoryState } from '../activity/activity-history.svelte';
import { updatePreferenceKey } from './update-checker';
import PluginDiscoveryPage from '../plugin-discovery/PluginDiscoveryPage.svelte';
import Page from '../../routes/+page.svelte';
import DiscoverPage from '../../routes/discover/+page.svelte';
import MigratePage from '../../routes/migrate/+page.svelte';

const navigationMocks = vi.hoisted(() => ({
	goto: vi.fn()
}));

vi.mock('$app/navigation', () => ({ goto: navigationMocks.goto }));

let scanRequests: Array<{ stage: string; pluginIds?: string[] }> = [];
let installRequests: Array<{
	pluginId?: string;
	repositoryUrl?: string;
	packageFile?: string;
	version: string;
	installIds: string[];
	destinationPath: string;
}> = [];
let pluginActionRequests: Array<{
	action: string;
	pluginId?: string;
	installId?: string;
	sourceInstallId?: string;
	destinationInstallIds?: string[];
	mode?: 'copy' | 'move';
	pluginIds?: string[];
	sourcePath?: string;
	enabled?: boolean;
	sources?: Array<{
		pluginId: string;
		sourceInstallId: string;
		mode?: 'copy' | 'move';
		destinationInstallIds?: string[];
	}>;
	hpath?: string;
	migrateLegacyPath?: boolean;
	keepPathAlias?: 'hpath' | 'HOUDINI_PATH';
	pathAlias?: 'hpath' | 'HOUDINI_PATH';
	writeHpath?: boolean;
	preservePathAliases?: boolean;
	replacePathAlias?: 'hpath' | 'HOUDINI_PATH';
}> = [];
let holdPluginAction = false;
let releasePluginAction: (() => void) | null = null;
let holdInstall = false;

function ignoreResizeObserverError(event: ErrorEvent) {
	if (event.message === 'ResizeObserver loop completed with undelivered notifications.') {
		event.preventDefault();
		event.stopImmediatePropagation();
	}
}

const discoveryResponse = {
	installs: [
		{
			id: 'install:houdini-21.0-455-test',
			label: 'Houdini 21.0',
			version: '21.0',
			build: '455',
			platform: 'Windows',
			architecture: 'x86_64',
			role: 'Detected by hconfig',
			hfs: 'C:/Program Files/Side Effects Software/Houdini 21.0.455',
			hconfig: 'C:/Program Files/Side Effects Software/Houdini 21.0.455/bin/hconfig.exe',
			userPreferences: 'C:/Users/test/Documents/houdini21.0',
			packageDirectory: 'C:/Users/test/Documents/houdini21.0/packages',
			packageRoots: [{ path: 'C:/Users/test/Documents/houdini21.0/packages', origin: 'user' }],
			packageCount: 1,
			packageFiles: ['MOPS.json'],
			houdiniPath: [],
			variables: {},
			health: 'ready',
			diagnostics: [] as string[],
			scannedAt: '2026-09-06T00:00:00.000Z'
		}
	],
	plugins: [
		{
			id: 'package:mops',
			name: 'MOPS',
			description: 'Discovered from a Houdini package configuration.',
			author: 'toadstorm',
			version: 'v1.10.0',
			license: 'Not declared',
			source: 'C:/Users/test/Documents/houdini21.0/packages/MOPS',
			tags: ['hconfig', 'user'],
			packageFile: 'MOPS.json',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
			origin: 'user',
			valid: true,
			versionSource: 'git',
			gitRef: 'v1.10.0',
			gitCommit: 'abc1234',
			repositoryUrl: 'https://github.com/toadstorm/MOPS',
			availableVersions: ['v1.10.0', 'v1.9.2e'],
			installedVersions: ['v1.10.0'],
			sources: [
				{
					path: 'C:/Users/test/Desktop/DCC/MOPS',
					exists: true,
					version: 'v1.10.0',
					versionSource: 'git',
					gitRef: 'v1.10.0',
					repositoryUrl: 'https://github.com/toadstorm/MOPS',
					availableVersions: ['v1.10.0', 'v1.9.2e']
				}
			],
			stalePaths: ['C:/Users/test/Documents/HPM/plugins/mops']
		},
		{
			id: 'package:qlib',
			name: 'qLib',
			description: 'Discovered from a Houdini package configuration.',
			version: '2.4.1',
			license: 'Not declared',
			source: 'C:/Users/test/Documents/houdini21.0/packages/qLib',
			tags: ['hconfig', 'user'],
			packageFile: 'qLib.json',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/qLib.json',
			origin: 'user',
			valid: true
		},
		{
			id: 'package:apex',
			name: 'Apex',
			description: 'Discovered from a Houdini package configuration.',
			version: 'Unversioned',
			license: 'Not declared',
			source: 'C:/Program Files/Side Effects Software/Houdini 21.0.455/packages/apex',
			tags: ['hconfig', 'install'],
			packageFile: 'apex.json',
			packagePath: 'C:/Program Files/Side Effects Software/Houdini 21.0.455/packages/apex.json',
			origin: 'install',
			valid: true
		}
	],
	targets: [
		{
			pluginId: 'package:mops',
			installId: 'install:houdini-21.0-455-test',
			status: 'enabled',
			artifactVersion: null,
			packageFile: 'MOPS.json',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
			sourcePaths: ['C:/Users/test/Desktop/DCC/MOPS'],
			usesLegacyPath: true,
			origin: 'user',
			note: 'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops; available source: C:/Users/test/Desktop/DCC/MOPS'
		},
		{
			pluginId: 'package:qlib',
			installId: 'install:houdini-21.0-455-test',
			status: 'enabled',
			artifactVersion: '2.4.1',
			packageFile: 'qLib.json',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/qLib.json',
			origin: 'user',
			note: 'Package config was discovered and is enabled by default.'
		},
		{
			pluginId: 'package:apex',
			installId: 'install:houdini-21.0-455-test',
			status: 'enabled',
			artifactVersion: null,
			packageFile: 'apex.json',
			packagePath: 'C:/Program Files/Side Effects Software/Houdini 21.0.455/packages/apex.json',
			origin: 'install',
			note: 'Package config was discovered and is enabled by default.'
		}
	],
	scannedAt: '2026-09-06T00:00:00.000Z',
	stageScannedAt: {
		installs: '2026-09-06T00:00:00.000Z',
		plugins: '2026-09-06T00:01:00.000Z',
		git: null
	},
	gitSyncedAt: null,
	gitSyncedPluginIds: [],
	persistedAt: '2026-09-06T00:01:00.000Z',
	source: 'live' as const,
	diagnostics: []
};

const pluginDiscoveryCandidate = {
	id: 'github:example/houdini-tools',
	source: 'github' as const,
	name: 'Houdini Tools',
	description: 'A test package resolved from GitHub.',
	author: 'Example',
	license: 'MIT',
	repositoryUrl: 'https://github.com/example/houdini-tools',
	owner: 'example',
	repository: 'houdini-tools',
	defaultBranch: 'main',
	versions: [
		{ value: 'v1.2.0', label: 'v1.2.0', kind: 'tag' as const, isLatest: true },
		{ value: 'main', label: 'main', kind: 'commit' as const }
	],
	packageFile: 'houdini-tools.json',
	packageFiles: ['houdini-tools.json'],
	manifestPreflight: {
		'houdini-tools.json': { content: '{}', recognized: true, fatal: false, issues: [] }
	},
	manifestSource: 'repository' as const,
	warnings: [],
	tags: ['github']
};

beforeEach(() => {
	navigationMocks.goto.mockReset().mockResolvedValue(undefined);
	activityHistoryState.events = [];
	activityHistoryState.initialized = false;
	window.addEventListener('error', ignoreResizeObserverError, true);
});

afterEach(async () => {
	await cleanup();
	window.removeEventListener('error', ignoreResizeObserverError, true);
	resetLibraryDiscoveryCache();
	resetMigrateNavigationState();
	libraryNavigationState.view = 'map';
	libraryNavigationState.searchQuery = '';
	libraryNavigationState.selectedNodeId = null;
	libraryNavigationState.connectionFilterNodeId = null;
	libraryNavigationState.focusNodeId = null;
	localStorage.removeItem('hpm:last-selected-node');
	localStorage.removeItem('hpm:activity-history');
	localStorage.removeItem('hpm:activity-settings');
	vi.unstubAllGlobals();
});

function stubDiscovery(
	response: typeof discoveryResponse = discoveryResponse,
	snapshotResponse: typeof discoveryResponse | null = null,
	config: Record<string, unknown> = {
		path: 'C:/Users/test/Documents/HPM/plugins/mops',
		enable: false
	}
) {
	scanRequests = [];
	installRequests = [];
	pluginActionRequests = [];
	holdPluginAction = false;
	releasePluginAction = null;
	holdInstall = false;
	localStorage.setItem('hpm:last-selected-node', 'plugin:package:mops');
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const requestUrl = typeof input === 'string' ? input : input.toString();
			const requestPath = new URL(requestUrl, 'http://localhost').pathname;
			if (
				requestPath === '/__hpm/houdini/workspace' &&
				JSON.parse(String(init?.body)).action === 'review-source'
			)
				return Response.json({
					review: { digest: 'reviewed', files: [{ path: 'C:/packages/MOPS.json' }], warnings: [] }
				});
			if (requestPath === '/__hpm/plugin-discovery/catalog') {
				return new Response(
					JSON.stringify({
						plugins: [
							{
								id: 'mops',
								name: 'MOPS',
								description: 'Motion operators for Houdini.',
								author: 'toadstorm',
								license: 'MIT',
								repositoryUrl: 'https://github.com/toadstorm/MOPS',
								packageFile: 'MOPS.json',
								tags: ['motion', 'tools']
							}
						]
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (requestPath === '/__hpm/plugin-discovery/resolve') {
				const request = JSON.parse(String(init?.body)) as { urls: string[] };
				return new Response(
					JSON.stringify({
						results: request.urls.map((url) =>
							url === 'https://github.com/toadstorm/MOPS'
								? {
										input: url,
										candidate: {
											...pluginDiscoveryCandidate,
											id: 'github:toadstorm/mops',
											name: 'MOPS',
											repositoryUrl: url,
											owner: 'toadstorm',
											repository: 'MOPS',
											versions: [
												{ value: 'v1.10.0', kind: 'tag', isLatest: true },
												{ value: 'v1.9.2e', kind: 'tag' }
											],
											packageFile: 'MOPS.json',
											packageFiles: ['MOPS.json'],
											manifestPreflight: {
												'MOPS.json': {
													content: '{"hpath":"$MOPS"}',
													recognized: true,
													fatal: false,
													issues: []
												}
											},
											manifestSource: 'catalog'
										}
									}
								: url === pluginDiscoveryCandidate.repositoryUrl
									? { input: url, candidate: pluginDiscoveryCandidate }
									: { input: url, error: 'No valid Houdini package manifest was found.' }
						)
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (requestPath === '/__hpm/houdini/snapshot') {
				if (!snapshotResponse) return new Response(null, { status: 404 });
				return new Response(
					JSON.stringify({
						...snapshotResponse,
						source: 'saved',
						persistedAt: snapshotResponse.persistedAt ?? '2026-09-06T00:01:00.000Z'
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (requestPath === '/__hpm/houdini/clear-cache') {
				return new Response(JSON.stringify({ cleared: true }), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}
			if (requestPath === '/__hpm/houdini/installs') {
				return new Response(JSON.stringify(response), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}
			if (requestPath === '/__hpm/houdini/plugin-action') {
				const request = JSON.parse(String(init?.body)) as {
					action: string;
					pluginId?: string;
					installId?: string;
					destinationInstallId?: string;
					sources?: Array<{
						pluginId: string;
						sourceInstallId: string;
						mode?: 'copy' | 'move';
						destinationInstallIds?: string[];
					}>;
					sourcePath?: string;
					enabled?: boolean;
					hpath?: string;
					migrateLegacyPath?: boolean;
					pathAlias?: 'hpath' | 'HOUDINI_PATH';
					writeHpath?: boolean;
					preservePathAliases?: boolean;
					replacePathAlias?: 'hpath' | 'HOUDINI_PATH';
				};
				pluginActionRequests.push(request);
				if (holdPluginAction) {
					await new Promise<void>((resolve) => {
						releasePluginAction = resolve;
					});
				}
				return new Response(
					JSON.stringify({
						message:
							request.action === 'migrate-configs'
								? `Copied ${(request.sources?.length ?? 0) === 1 ? '1 plugin config' : `${request.sources?.length ?? 0} plugin configs`} to Houdini 20.0.`
								: request.action === 'set-enabled'
									? `MOPS ${request.enabled ? 'enabled' : 'disabled'} for the selected Houdini install.`
									: request.action === 'get-config'
										? 'Loaded MOPS.json.'
										: request.action === 'update-config'
											? 'Updated MOPS.json.'
											: 'Plugin refreshed',
						config: request.action === 'get-config' ? config : undefined,
						discovery:
							request.action === 'migrate-configs' ||
							request.action === 'set-enabled' ||
							request.action === 'update-config'
								? {
										...response,
										targets: response.targets.map((target) =>
											target.pluginId === request.pluginId && target.installId === request.installId
												? {
														...target,
														...(request.action === 'set-enabled'
															? { status: request.enabled ? 'enabled' : 'disabled' }
															: { sourcePaths: [request.hpath] })
													}
												: target
										)
									}
								: undefined
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (requestPath === '/__hpm/houdini/destination-preflight') {
				const request = JSON.parse(String(init?.body)) as {
					destinationPath: string;
				};
				return new Response(
					JSON.stringify({
						destinationPath: request.destinationPath,
						fingerprint: '0'.repeat(64),
						state: 'empty',
						entries: [],
						unsafeEntries: []
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (
				requestPath === '/__hpm/houdini/install' ||
				requestPath === '/__hpm/houdini/install-progress'
			) {
				const request = JSON.parse(String(init?.body)) as {
					pluginId?: string;
					repositoryUrl?: string;
					packageFile?: string;
					version: string;
					installIds: string[];
					destinationPath: string;
				};
				installRequests.push(request);
				if (holdInstall) {
					return new Promise<never>((_, reject) => {
						init?.signal?.addEventListener('abort', () =>
							reject(new DOMException('The operation was aborted.', 'AbortError'))
						);
					});
				}
				return new Response(
					JSON.stringify({
						message: `MOPS ${request.version} installed at ${request.destinationPath}.`,
						discovery: response
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (requestPath !== '/__hpm/houdini/scan') {
				throw new Error(`Unexpected request: ${requestPath}`);
			}

			const request = JSON.parse(String(init?.body)) as (typeof scanRequests)[number];
			scanRequests.push(request);
			return new Response(
				JSON.stringify({
					...response,
					stageScannedAt: {
						...response.stageScannedAt,
						[request.stage]: new Date().toISOString()
					},
					plugins: response.plugins.map((plugin) => ({
						...plugin,
						gitSyncedAt:
							request.stage === 'git' && (request.pluginIds ?? ['package:mops']).includes(plugin.id)
								? new Date().toISOString()
								: null
					})),
					gitSyncedAt: request.stage === 'git' ? new Date().toISOString() : null,
					gitSyncedPluginIds: request.stage === 'git' ? (request.pluginIds ?? ['package:mops']) : []
				}),
				{
					status: 200,
					headers: { 'content-type': 'application/json' }
				}
			);
		})
	);
}

it('navigates the Configure action to the Configure route', async () => {
	stubDiscovery();
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await page.getByRole('button', { name: 'Configure Houdini 21.0' }).click();

	await expect
		.poll(() => navigationMocks.goto)
		.toHaveBeenCalledWith(
			'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
		);
});

it('links to the full-page Plugin Migrator and copies all available plugins to selected installs', async () => {
	const migrationResponse = {
		...discoveryResponse,
		installs: [
			discoveryResponse.installs[0],
			{
				...discoveryResponse.installs[0],
				id: 'install:houdini-20.0-500-test',
				label: 'Houdini 20.0',
				version: '20.0',
				userPreferences: 'C:/Users/test/Documents/houdini20.0',
				packageDirectory: 'C:/Users/test/Documents/houdini20.0/packages',
				packageRoots: [
					{ path: 'C:/Users/test/Documents/houdini20.0/packages', origin: 'user' as const }
				],
				packageFiles: []
			},
			{
				...discoveryResponse.installs[0],
				id: 'install:houdini-21.5-600-test',
				label: 'Houdini 21.5',
				version: '21.5',
				userPreferences: 'C:/Users/test/Documents/houdini21.5',
				packageDirectory: 'C:/Users/test/Documents/houdini21.5/packages',
				packageRoots: [
					{ path: 'C:/Users/test/Documents/houdini21.5/packages', origin: 'user' as const }
				],
				packageFiles: []
			}
		]
	} as typeof discoveryResponse;
	stubDiscovery(migrationResponse, migrationResponse);
	await render(Page);

	await expect
		.element(page.getByRole('link', { name: 'Migrate', exact: true }))
		.toBeInTheDocument();
	await cleanup();
	await render(MigratePage);
	await expect.element(page.getByRole('heading', { name: 'Plugin Migrator' })).toBeInTheDocument();
	await expect.element(page.getByText('Apex', { exact: true })).not.toBeInTheDocument();
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();
	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: /Select MOPS/ })
		.click();
	await expect.element(page.getByRole('heading', { name: 'MOPS' })).toBeInTheDocument();
	expect(document.querySelector('[data-plugin-route="package:mops"]')).not.toBeNull();
	await page.getByRole('button', { name: 'Copy plugin configs', exact: true }).click();

	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toEqual({
			action: 'migrate-configs',
			destinationInstallId: 'install:houdini-20.0-500-test',
			sources: [
				{
					pluginId: 'package:mops',
					sourceInstallId: 'install:houdini-21.0-455-test',
					packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
					mode: 'copy',
					destinationInstallIds: ['install:houdini-20.0-500-test']
				}
			]
		});
	await expect
		.element(page.getByText('Copied 1 plugin config to Houdini 20.0.', { exact: true }))
		.toBeInTheDocument();
});

it('requires a file choice when migrating a plugin with two versions on disk', async () => {
	const second = 'C:/Users/test/Documents/houdini21.0/packages/MOPS-v2.json';
	const multiple = {
		...discoveryResponse,
		targets: [
			...discoveryResponse.targets,
			{ ...discoveryResponse.targets[0], packageFile: 'MOPS-v2.json', packagePath: second }
		]
	};
	stubDiscovery(multiple, multiple);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();
	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select MOPS', exact: true })
		.click();
	const open = page.getByRole('button', { name: 'Open config', exact: true });
	await expect.element(open).toBeDisabled();
	await page.getByRole('combobox', { name: 'Source package file' }).selectOptions(second);
	await open.click();
	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toMatchObject({ action: 'open-config', packagePath: second });
});
it('opens the selected source config with a loading spinner', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();
	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select MOPS', exact: true })
		.click();

	holdPluginAction = true;
	const openButton = page.getByRole('button', { name: 'Open config', exact: true });
	await openButton.click();
	await expect.element(openButton).toBeDisabled();
	expect(document.querySelector('.preview-spinner')).not.toBeNull();
	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toEqual({
			action: 'open-config',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
			pluginId: 'package:mops',
			installId: 'install:houdini-21.0-455-test'
		});
	releasePluginAction?.();
	await expect.element(openButton).not.toBeDisabled();
});

it('does not select another plugin when the active plugin is untoggled', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select qLib', exact: true })
		.click();
	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select MOPS', exact: true })
		.click();
	await expect.element(page.getByRole('heading', { name: 'MOPS' })).toBeInTheDocument();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Toggle MOPS', exact: true })
		.click();
	expect(document.querySelector('[data-plugin-route="package:mops"]')).toBeNull();

	await expect
		.element(
			page.getByText('Enable a plugin to reveal its possible source installs.', { exact: true })
		)
		.toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'MOPS' })).not.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Select MOPS', exact: true }))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Toggle qLib', exact: true }))
		.toBeInTheDocument();
});

it('stages and unstages a plugin from the isolated toggle rectangle', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Toggle qLib', exact: true })
		.click();
	expect(document.querySelector('[data-plugin-route="package:qlib"]')).not.toBeNull();
	await expect
		.element(
			page.getByRole('region', { name: 'Plugins' }).getByRole('button', {
				name: 'Toggle qLib',
				exact: true
			})
		)
		.toHaveClass(/selected/);

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Toggle qLib', exact: true })
		.click();
	expect(document.querySelector('[data-plugin-route="package:qlib"]')).toBeNull();
});

it('shows migration status for staged plugin configs', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select migration setup for qLib', exact: true })
		.click();

	await expect
		.element(page.getByRole('complementary', { name: 'Migration status' }))
		.toBeInTheDocument();
	await expect
		.element(
			page
				.getByRole('complementary', { name: 'Migration status' })
				.getByText('qLib', { exact: true })
		)
		.toBeInTheDocument();
	await expect.element(page.getByText('1 config', { exact: true })).toBeInTheDocument();
	await expect
		.element(page.getByRole('progressbar', { name: 'qLib migration progress' }))
		.toHaveAttribute('aria-valuenow', '0');
});

it('shows existing config badges and refreshes destination configs', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select migration setup for MOPS', exact: true })
		.click();

	expect(document.querySelectorAll('.existing-config-indicator').length).toBe(1);

	const refreshButton = page.getByRole('button', {
		name: 'Refresh destination configs',
		exact: true
	});
	await expect.element(refreshButton).toBeInTheDocument();
	await refreshButton.click();
	await expect.element(refreshButton).not.toBeDisabled();
});

it('shows action and destination cards when a plugin gear is selected', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select migration setup for qLib', exact: true })
		.click();

	await expect
		.element(
			page.getByRole('region', { name: 'Plugins' }).getByRole('button', {
				name: 'Deselect migration setup for qLib',
				exact: true
			})
		)
		.toHaveClass(/active/);

	await expect.element(page.getByRole('radio', { name: 'Copy', exact: true })).toBeInTheDocument();
	await expect
		.element(
			page
				.getByRole('region', { name: 'Destination targets' })
				.getByText('Select a plugin gear', { exact: true })
		)
		.not.toBeInTheDocument();
});

it('keeps 20.5 then 21.0 selected for Aelib source installs', async () => {
	const aelibInstalls = [
		{ id: 'install:houdini-22.0-test', label: 'Houdini 22.0', version: '22.0', build: '100' },
		{ id: 'install:houdini-21.0-test', label: 'Houdini 21.0', version: '21.0', build: '455' },
		{ id: 'install:houdini-20.5-test', label: 'Houdini 20.5', version: '20.5', build: '550' },
		{ id: 'install:houdini-20.0-test', label: 'Houdini 20.0', version: '20.0', build: '500' },
		{ id: 'install:houdini-19.5-test', label: 'Houdini 19.5', version: '19.5', build: '600' }
	].map((install) => ({
		...discoveryResponse.installs[0],
		...install,
		userPreferences: `C:/Users/test/Documents/houdini${install.version}`,
		packageDirectory: `C:/Users/test/Documents/houdini${install.version}/packages`,
		packageRoots: [
			{
				path: `C:/Users/test/Documents/houdini${install.version}/packages`,
				origin: 'user' as const
			}
		]
	}));
	const aelibResponse = {
		...discoveryResponse,
		installs: aelibInstalls,
		plugins: [
			...discoveryResponse.plugins.filter((plugin) => plugin.id !== 'package:aelib'),
			{
				id: 'package:aelib',
				name: 'Aelib',
				description: 'Discovered from a Houdini package configuration.',
				author: 'test',
				version: '1.0.0',
				license: 'Not declared',
				source: 'C:/Users/test/Documents/houdini22.0/packages/Aelib',
				tags: ['hconfig', 'user'],
				packageFile: 'Aelib.json',
				packagePath: 'C:/Users/test/Documents/houdini22.0/packages/Aelib.json',
				origin: 'user',
				valid: true
			}
		],
		targets: [
			...discoveryResponse.targets,
			...aelibInstalls.map((install) => ({
				pluginId: 'package:aelib',
				installId: install.id,
				status: 'enabled' as const,
				artifactVersion: '1.0.0',
				packageFile: 'Aelib.json',
				packagePath: `${install.packageDirectory}/Aelib.json`,
				origin: 'user' as const,
				note: 'Package config was discovered and is enabled by default.'
			}))
		]
	} as typeof discoveryResponse;

	stubDiscovery(aelibResponse, aelibResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select Aelib', exact: true })
		.click();

	const source205 = page.getByRole('radio', { name: /Houdini 20\.5/ });
	const source210 = page.getByRole('radio', { name: /Houdini 21\.0/ });
	const source220 = page.getByRole('radio', { name: /Houdini 22\.0/ });

	await expect.element(source220).toBeChecked();
	await page
		.getByRole('region', { name: 'Possible source installs' })
		.getByText('Houdini 20.5', { exact: true })
		.click();
	await expect.element(source205).toBeChecked();
	await page
		.getByRole('region', { name: 'Destination targets' })
		.getByRole('checkbox', { name: /Houdini 22\.0/ })
		.click();
	await page.getByRole('button', { name: 'Copy plugin configs', exact: true }).click();
	await expect
		.poll(() => pluginActionRequests.at(-1)?.sources?.[0]?.sourceInstallId)
		.toBe('install:houdini-20.5-test');

	await page
		.getByRole('region', { name: 'Possible source installs' })
		.getByText('Houdini 21.0', { exact: true })
		.click();
	await expect.element(source210).toBeChecked();
	await expect.element(source205).not.toBeChecked();
	await expect.element(source220).not.toBeChecked();
	await page.getByRole('button', { name: 'Copy plugin configs', exact: true }).click();
	await expect
		.poll(() => pluginActionRequests.at(-1)?.sources?.[0]?.sourceInstallId)
		.toBe('install:houdini-21.0-test');
});

it('syncs setup columns when a staged plugin is selected and deselected', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select qLib', exact: true })
		.click();

	await expect.element(page.getByRole('heading', { name: 'qLib' })).toBeInTheDocument();
	await expect.element(page.getByRole('radio', { name: 'Copy', exact: true })).toBeInTheDocument();
	await expect
		.element(page.getByText('Select a plugin gear', { exact: true }))
		.not.toBeInTheDocument();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Deselect qLib', exact: true })
		.click();

	await expect.element(page.getByRole('heading', { name: 'qLib' })).not.toBeInTheDocument();
	await expect
		.element(
			page
				.getByRole('region', { name: 'Action' })
				.getByText('Select a plugin gear', { exact: true })
		)
		.toBeInTheDocument();
	await expect
		.element(
			page
				.getByRole('region', { name: 'Destination targets' })
				.getByText('Select a plugin gear', { exact: true })
		)
		.toBeInTheDocument();
});

it('preserves the active preview when a deselected enabled plugin is untoggled', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(MigratePage);
	await page.getByRole('radio', { name: 'Plugins', exact: true }).click();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select qLib', exact: true })
		.click();
	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Select MOPS', exact: true })
		.click();
	await expect.element(page.getByRole('heading', { name: 'MOPS' })).toBeInTheDocument();

	await page
		.getByRole('region', { name: 'Plugins' })
		.getByRole('button', { name: 'Toggle qLib', exact: true })
		.click();

	await expect.element(page.getByRole('heading', { name: 'MOPS' })).toBeInTheDocument();
});

it('previews removal of HOUDINI_PATH when migrating path to hpath', async () => {
	stubDiscovery(discoveryResponse, null, {
		path: 'C:/Users/test/Documents/HPM/plugins/mops',
		HOUDINI_PATH: 'C:/Users/test/Documents/houdini21.0/packages',
		enable: false
	});
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await page.getByRole('button', { name: 'Configure Houdini 21.0' }).click();
	await expect
		.poll(() => navigationMocks.goto)
		.toHaveBeenCalledWith(
			'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
		);
});

it('edits and switches a HOUDINI_PATH source alias with reference rewriting', async () => {
	stubDiscovery(discoveryResponse, null, {
		HOUDINI_PATH: 'C:/Users/test/Documents/HPM/plugins/mops',
		env: { CUSTOM_ROOT: '$HOUDINI_PATH/bin' },
		enable: false
	});
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await page.getByRole('button', { name: 'Configure Houdini 21.0' }).click();
	await expect
		.poll(() => navigationMocks.goto)
		.toHaveBeenCalledWith(
			'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
		);
});

it('uses the existing nested HOUDINI_PATH value when selecting that alias', async () => {
	stubDiscovery(discoveryResponse, null, {
		hpath: 'C:/Users/test/Plugins/MOPS',
		env: [{ HOUDINI_PATH: 'C:/Users/test/Documents/houdini21.0/packages', OTHER: 'C:/other' }],
		enable: false
	});
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await page.getByRole('button', { name: 'Configure Houdini 21.0' }).click();
	await expect
		.poll(() => navigationMocks.goto)
		.toHaveBeenCalledWith(
			'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
		);
});

it('hides target-specific actions for a missing plugin target', async () => {
	const missingTargetResponse = {
		...discoveryResponse,
		plugins: discoveryResponse.plugins.map((plugin) =>
			plugin.id === 'package:mops'
				? {
						...plugin,
						sources: plugin.sources?.map((source) => ({ ...source, exists: false }))
					}
				: plugin
		),
		targets: discoveryResponse.targets.map((target) =>
			target.pluginId === 'package:mops' ? { ...target, status: 'missing' as const } : target
		)
	} as typeof discoveryResponse;
	stubDiscovery(missingTargetResponse);
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Rescan plugin configs', exact: true }).first())
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Rescan plugin configs', exact: true }).nth(1))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Open packages folder for Houdini 21.0' }))
		.toBeInTheDocument();
	await expect
		.element(page.getByText('C:/Users/test/Desktop/DCC/MOPS', { exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Configure Houdini 21.0' }))
		.toHaveClass(/issue-config-button/);
	await expect
		.element(page.getByRole('button', { name: 'Rescan config for Houdini 21.0' }))
		.toBeInTheDocument();
	await page.getByRole('button', { name: 'Rescan config for Houdini 21.0' }).click();
	await expect
		.poll(() => scanRequests.at(-1))
		.toEqual({
			stage: 'plugins',
			pluginIds: ['package:mops']
		});
	await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
	await expect
		.element(page.getByRole('heading', { name: 'Plugin source not found', exact: true }))
		.toBeInTheDocument();
	await expect
		.element(
			page.getByText(
				'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops; available source: C:/Users/test/Desktop/DCC/MOPS',
				{ exact: true }
			)
		)
		.toBeInTheDocument();
	await page.getByRole('button', { name: 'Open config', exact: true }).click();
	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toEqual({
			action: 'open-config',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
			pluginId: 'package:mops',
			installId: 'install:houdini-21.0-455-test'
		});
	await page.getByRole('button', { name: 'Open packages folder for Houdini 21.0' }).click();
	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toEqual({
			action: 'open-package-folder',
			pluginId: 'package:mops',
			installId: 'install:houdini-21.0-455-test'
		});
	await expect
		.element(page.getByRole('button', { name: 'Open JSON config for Houdini 21.0' }))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Enable plugin for Houdini 21.0' }))
		.toBeDisabled();
	await expect
		.element(page.getByRole('button', { name: 'Disable plugin for Houdini 21.0' }))
		.not.toBeInTheDocument();
});

it('shows invalid package JSON details for a plugin target', async () => {
	const invalidJsonNote =
		'Invalid package JSON: Expected property name or } in JSON at position 18';
	const invalidJsonResponse = {
		...discoveryResponse,
		targets: discoveryResponse.targets.map((target) =>
			target.pluginId === 'package:mops'
				? { ...target, status: 'warning' as const, note: invalidJsonNote }
				: target
		)
	} as typeof discoveryResponse;
	stubDiscovery(invalidJsonResponse);
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }))
		.toBeInTheDocument();
	await expect.element(page.getByText(invalidJsonNote, { exact: true })).not.toBeInTheDocument();
	await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
	await expect
		.element(page.getByRole('heading', { name: 'Invalid package JSON', exact: true }))
		.toBeInTheDocument();
	await expect.element(page.getByText(invalidJsonNote, { exact: true })).toBeInTheDocument();
	await page
		.getByRole('dialog', { name: 'Invalid package JSON' })
		.getByRole('button', { name: 'Configure', exact: true })
		.click();
	await expect
		.poll(() => navigationMocks.goto)
		.toHaveBeenCalledWith(
			'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
		);
	await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
	await page.getByRole('button', { name: 'Open config', exact: true }).click();
	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toEqual({
			action: 'open-config',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
			pluginId: 'package:mops',
			installId: 'install:houdini-21.0-455-test'
		});
});

it('groups repeated config issues and selects the matching plugin node', async () => {
	const secondInstallId = 'install:houdini-22.0-100-test';
	const issueResponse = {
		...discoveryResponse,
		installs: [
			...discoveryResponse.installs,
			{
				...discoveryResponse.installs[0],
				id: secondInstallId,
				label: 'Houdini 22.0',
				version: '22.0',
				build: '100'
			}
		],
		targets: [
			{
				...discoveryResponse.targets[0],
				status: 'warning' as const,
				note: 'Package config has a compatibility issue.'
			},
			{
				...discoveryResponse.targets[0],
				installId: secondInstallId,
				status: 'warning' as const,
				note: 'Package config has a compatibility issue.'
			},
			...discoveryResponse.targets.slice(1)
		]
	} as typeof discoveryResponse;
	stubDiscovery(issueResponse);
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	const issueTrigger = page.getByRole('button', { name: /1 Issues/ });
	await issueTrigger.click();
	await page
		.getByRole('combobox', { name: 'Filter issues by config' })
		.selectOptions(
			JSON.stringify([
				'install:houdini-22.0-100-test',
				'MOPS.json',
				'C:/Users/test/Documents/houdini21.0/packages/MOPS.json'
			])
		);
	await expect
		.element(
			page.getByRole('button', { name: 'Open MOPS issue details for Houdini 22.0 / build 100' })
		)
		.toBeInTheDocument();
	await expect
		.element(
			page.getByRole('button', { name: 'Open MOPS issue details for Houdini 21.0 / build 455' })
		)
		.not.toBeInTheDocument();
	await page.getByRole('combobox', { name: 'Filter issues by config' }).selectOptions('all');
	await page.getByRole('checkbox', { name: 'Group builds' }).click();
	await expect
		.element(
			page.getByRole('button', {
				name: 'Open MOPS issue details for Houdini 21.0 / build 455, Houdini 22.0 / build 100'
			})
		)
		.toBeInTheDocument();
	await page.getByRole('button', { name: 'Close issue checker' }).click();
	await expect.element(issueTrigger).toBeInTheDocument();
	await page.getByRole('button', { name: 'Table', exact: true }).click();
	await issueTrigger.click();

	await page
		.getByRole('button', {
			name: 'Open MOPS issue details for Houdini 21.0 / build 455, Houdini 22.0 / build 100'
		})
		.click();

	await expect.element(page.getByRole('table')).not.toBeInTheDocument();
	await expect
		.element(page.getByRole('heading', { name: 'MOPS', exact: true }))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('heading', { name: 'Issue checker', exact: true }))
		.not.toBeInTheDocument();
});

it('hydrates a saved snapshot without running automatic scans', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Saved', exact: true }))
		.toBeInTheDocument();
	await expect
		.poll(() =>
			activityHistoryState.events.some((event) => event.title === 'Discovery snapshot restored')
		)
		.toBe(true);
	await expect.poll(() => scanRequests).toEqual([]);
	await expect
		.element(page.getByRole('status', { name: 'Houdini installs: Saved' }))
		.toBeInTheDocument();
});

it('does not select a plugin when a scan completes without a saved selection', async () => {
	stubDiscovery();
	localStorage.removeItem('hpm:last-selected-node');
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await expect
		.element(page.getByRole('heading', { name: 'MOPS', exact: true }))
		.not.toBeInTheDocument();
});

it('preserves restored activity history when the home page records an event', async () => {
	localStorage.setItem(
		'hpm:activity-history',
		JSON.stringify([
			{
				id: 'stored-event',
				timestamp: '2026-09-05T00:00:00.000Z',
				kind: 'plugin',
				status: 'success',
				title: 'Enabled MOPS',
				detail: 'Houdini 21.0'
			}
		])
	);
	stubDiscovery(discoveryResponse, discoveryResponse);
	await render(Page);

	await expect
		.poll(() => activityHistoryState.events.some((event) => event.id === 'stored-event'))
		.toBe(true);
	expect(JSON.parse(localStorage.getItem('hpm:activity-history') ?? '[]')).toContainEqual(
		expect.objectContaining({ id: 'stored-event', title: 'Enabled MOPS' })
	);
});

it('restores the last selected node from local storage', async () => {
	stubDiscovery(discoveryResponse, discoveryResponse);
	localStorage.setItem('hpm:last-selected-node', 'plugin:package:qlib');
	await render(Page);

	await expect
		.element(page.getByRole('heading', { name: 'qLib', exact: true }))
		.toBeInTheDocument();
	await expect.poll(() => scanRequests).toEqual([]);
});

it('groups plugin targets that share a Houdini minor version', async () => {
	const secondInstallId = 'install:houdini-21.0-456-test';
	const groupedResponse = {
		...discoveryResponse,
		plugins: discoveryResponse.plugins.map((plugin) =>
			plugin.id === 'package:mops'
				? { ...plugin, installedVersions: ['v1.10.0', 'v1.9.2e'] }
				: plugin
		) as typeof discoveryResponse.plugins,
		installs: [
			...discoveryResponse.installs,
			{
				...discoveryResponse.installs[0],
				id: secondInstallId,
				build: '456',
				hfs: 'C:/Program Files/Side Effects Software/Houdini 21.0.456'
			},
			{
				...discoveryResponse.installs[0],
				id: 'install:houdini-22.0-100-test',
				label: 'Houdini 22.0',
				version: '22.0',
				build: '100',
				hfs: 'C:/Program Files/Side Effects Software/Houdini 22.0.100'
			}
		],
		targets: [
			...discoveryResponse.targets,
			{ ...discoveryResponse.targets[0], installId: secondInstallId }
		]
	} as typeof discoveryResponse;
	stubDiscovery(groupedResponse);
	await render(Page);

	await expect
		.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
		.toBeInTheDocument();
	await expect.element(page.getByRole('img', { name: '0 working configs' })).toBeInTheDocument();
	await expect.element(page.getByText('455', { exact: true })).toBeInTheDocument();
	await expect.element(page.getByText('456', { exact: true })).toBeInTheDocument();
	await expect
		.element(page.getByRole('button', { name: 'Open JSON config for Houdini 22.0', exact: true }))
		.not.toBeInTheDocument();

	await page
		.getByRole('button', { name: 'Open JSON config for Houdini 21.0', exact: true })
		.click();
	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toMatchObject({
			action: 'open-config',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
			pluginId: 'package:mops',
			installId: 'install:houdini-21.0-455-test'
		});
});

describe('activation workspace', () => {
	it('shows warning icons only on plugin nodes with warning targets', async () => {
		stubDiscovery();
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();

		const mopsNode = page.getByRole('group', { name: /MOPS/ });
		await expect.element(mopsNode).toBeInTheDocument();
		await expect
			.element(
				mopsNode.getByRole('img', {
					name: 'Warning: package config needs review',
					exact: true
				})
			)
			.toBeInTheDocument();

		const qlibNode = page.getByRole('group', { name: /qLib/ });
		await expect.element(qlibNode).toBeInTheDocument();
		await expect
			.element(
				qlibNode.getByRole('img', {
					name: 'Warning: package config needs review',
					exact: true
				})
			)
			.not.toBeInTheDocument();
	});

	it('selects an install from the map and updates the detail rail', async () => {
		stubDiscovery();
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: 'Library', exact: true }))
			.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Rescan all' })).toBeInTheDocument();
		await expect
			.poll(() => scanRequests.map(({ stage }) => stage))
			.toEqual(['installs', 'plugins']);
		await expect
			.element(page.getByRole('img', { name: 'Git not synced', exact: true }))
			.toBeInTheDocument();
		await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();

		await page.getByRole('button', { name: 'Rescan all' }).click();
		await expect
			.poll(() => scanRequests.map(({ stage }) => stage))
			.toEqual(['installs', 'plugins', 'installs', 'plugins', 'git']);
		await expect
			.element(page.getByRole('img', { name: 'Git synced just now', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('heading', { name: 'MOPS', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByText('C:/Users/test/Desktop/DCC/MOPS', { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByText('C:/Users/test/Documents/HPM/plugins/mops', { exact: true }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Config uses deprecated path key' }))
			.toBeInTheDocument();
		await expect
			.element(
				page.getByText(
					'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops; available source: C:/Users/test/Desktop/DCC/MOPS',
					{ exact: true }
				)
			)
			.toBeInTheDocument();
		await page
			.getByRole('dialog', { name: 'Config uses deprecated path key' })
			.getByRole('button', { name: 'Close target issue dialog' })
			.click();
		await expect
			.element(page.getByRole('link', { name: 'Open remote repository' }))
			.toHaveAttribute('href', 'https://github.com/toadstorm/MOPS');
		await expect
			.element(page.getByRole('button', { name: 'Install or update MOPS in Configure page' }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('group', { name: 'SideFX packages, 1 package configs' }))
			.toBeInTheDocument();

		await page.getByRole('group', { name: 'SideFX packages, 1 package configs' }).click();
		await expect
			.element(page.getByRole('heading', { name: 'SideFx Packages', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByText('apex.json / install / 1 enabled targets'))
			.toBeInTheDocument();

		await page.getByRole('group', { name: 'Houdini 21.0, 2 package configs' }).click();

		await expect
			.element(page.getByRole('heading', { name: 'Houdini 21.0.455', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByText('C:/Users/test/Documents/houdini21.0', { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('img', { name: '2 packages', exact: true }))
			.toBeInTheDocument();
		await expect.element(page.getByText('Plugin targets', { exact: true })).toBeInTheDocument();
		await expect
			.element(page.getByText('Plugin targets', { exact: true }).element().parentElement!)
			.toHaveTextContent('2');
		await expect
			.element(page.getByRole('button', { name: 'Select MOPS plugin', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Select qLib plugin', exact: true }))
			.toBeInTheDocument();
		await expect.element(page.getByText('MOPS.json', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('qLib.json', { exact: true })).toBeInTheDocument();
		await expect
			.element(
				page.getByRole('button', {
					name: 'Disable MOPS plugin for Houdini 21.0',
					exact: true
				})
			)
			.toBeInTheDocument();
		await page
			.getByRole('button', {
				name: 'Disable MOPS plugin for Houdini 21.0',
				exact: true
			})
			.click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toEqual({
				action: 'set-enabled',
				packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
				pluginId: 'package:mops',
				installId: 'install:houdini-21.0-455-test',
				enabled: false
			});
		await expect
			.element(
				page.getByRole('button', {
					name: 'Open config file MOPS.json for Houdini 21.0',
					exact: true
				})
			)
			.toBeInTheDocument();
		await expect
			.element(
				page.getByRole('button', {
					name: 'Open plugin folder MOPS for Houdini 21.0 at C:/Users/test/Desktop/DCC/MOPS',
					exact: true
				})
			)
			.toBeInTheDocument();
		await page
			.getByRole('button', {
				name: 'Open config file MOPS.json for Houdini 21.0',
				exact: true
			})
			.click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toEqual({
				action: 'open-config',
				packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
				pluginId: 'package:mops',
				installId: 'install:houdini-21.0-455-test'
			});
		await page
			.getByRole('button', {
				name: 'Open plugin folder MOPS for Houdini 21.0 at C:/Users/test/Desktop/DCC/MOPS',
				exact: true
			})
			.click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toEqual({
				action: 'open-source',
				pluginId: 'package:mops',
				sourcePath: 'C:/Users/test/Desktop/DCC/MOPS'
			});
		const officialPackageGroup = page
			.getByRole('complementary')
			.getByText('Official Houdini packages', { exact: true });
		await expect.element(officialPackageGroup).toBeInTheDocument();
		await officialPackageGroup.click();
		await expect
			.element(page.getByText('apex.json / install', { exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Rescan Houdini 21.0' }).click();
		await expect.poll(() => scanRequests.at(-1)).toEqual({ stage: 'installs' });
		await page.getByRole('button', { name: 'Select qLib plugin', exact: true }).click();
		await expect
			.element(page.getByRole('heading', { name: 'qLib', exact: true }))
			.toBeInTheDocument();
	});

	it('hides missing plugin configs from an install card', async () => {
		const missingConfigResponse = {
			...discoveryResponse,
			plugins: [
				...discoveryResponse.plugins,
				{
					id: 'package:hpaste',
					name: 'hpaste',
					description: 'Discovered from a Houdini package configuration.',
					version: 'Unknown',
					license: 'Not declared',
					source: 'C:/Users/test/Documents/houdini21.0/packages/hpaste',
					tags: ['hconfig', 'user'],
					packageFile: 'hpaste.json',
					packagePath: 'C:/Users/test/Documents/houdini21.0/packages/hpaste.json',
					origin: 'user' as const,
					valid: true
				}
			],
			targets: [
				...discoveryResponse.targets,
				{
					...discoveryResponse.targets[0],
					pluginId: 'package:hpaste',
					status: 'missing' as const,
					artifactVersion: null,
					packageFile: 'hpaste.json',
					packagePath: null,
					origin: 'user' as const,
					note: 'No package config was found for this install.'
				}
			]
		} as typeof discoveryResponse;
		stubDiscovery(missingConfigResponse);
		await render(Page);

		await page.getByRole('group', { name: 'Houdini 21.0, 2 package configs' }).click();
		const detailPanel = page.getByRole('complementary');
		await expect.element(detailPanel.getByText('hpaste', { exact: true })).not.toBeInTheDocument();
	});

	it('opens updates when there are no available updates but a version is pinned', async () => {
		const pinnedUpdateResponse = {
			...discoveryResponse,
			plugins: discoveryResponse.plugins.map((plugin) =>
				plugin.id === 'package:mops' ? { ...plugin, installedVersions: ['v1.9.2e'] } : plugin
			),
			targets: discoveryResponse.targets.map((target) =>
				target.pluginId === 'package:mops' ? { ...target, artifactVersion: 'v1.9.2e' } : target
			)
		} as typeof discoveryResponse;
		const pinnedUpdateKey = updatePreferenceKey({
			pluginId: 'package:mops',
			installId: 'install:houdini-21.0-455-test',
			packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
			currentVersion: 'v1.9.2e',
			latestVersion: 'v1.10.0'
		});
		localStorage.setItem('hpm:pinned-plugin-updates', JSON.stringify([pinnedUpdateKey]));
		stubDiscovery(pinnedUpdateResponse);
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		const updatesButton = page.getByRole('button', { name: '0 Updates', exact: true });
		await expect.element(updatesButton).toBeEnabled();
		await updatesButton.click();

		const updatesDialog = page.getByRole('dialog', { name: 'Plugin Updates' });
		await expect.element(updatesDialog).toBeInTheDocument();
		await expect
			.element(updatesDialog.getByText('No unpinned updates.', { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(updatesDialog.getByRole('heading', { name: 'Pinned versions', exact: true }))
			.toBeInTheDocument();
		await expect.element(updatesDialog.getByText('v1.9.2e', { exact: true })).toBeInTheDocument();
		await expect
			.element(
				updatesDialog.getByRole('button', { name: 'Allow updates for MOPS on Houdini 21.0' })
			)
			.toBeInTheDocument();
	});

	it('opens the issue checker when there are no issues', async () => {
		const noIssueResponse = {
			...discoveryResponse,
			targets: discoveryResponse.targets.map((target) => ({
				...target,
				status: 'enabled' as const,
				note: 'Package config was discovered and is enabled by default.',
				issues: [],
				issueKinds: [],
				usesLegacyPath: false,
				pathAliasConflict: undefined,
				undefinedVariableReferences: []
			}))
		} as typeof discoveryResponse;
		stubDiscovery(noIssueResponse);
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		const issuesButton = page.getByRole('button', { name: '0 Issues', exact: true });
		await expect.element(issuesButton).toBeEnabled();
		await issuesButton.click();

		const issuesDialog = page.getByRole('dialog', { name: 'Issue checker' });
		await expect.element(issuesDialog).toBeInTheDocument();
		await expect
			.element(issuesDialog.getByText('0 config issues across the workspace', { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(issuesDialog.getByRole('button', { name: /Open .* issue details/ }))
			.not.toBeInTheDocument();
	});

	it('switches to the table and filters plugin rows', async () => {
		stubDiscovery();
		await render(Page);

		await page.getByRole('button', { name: 'Table' }).click();
		await expect.element(page.getByRole('table')).toBeInTheDocument();
		const pluginRows = page.getByRole('row');
		await expect.element(pluginRows.nth(1)).toHaveTextContent(/MOPS/);
		await expect.element(pluginRows.nth(2)).toHaveTextContent(/qLib/);
		await expect.element(pluginRows.nth(3)).toHaveTextContent(/Apex/);

		const filter = page.getByRole('searchbox', { name: 'Filter plugins or installs' });
		await filter.fill('qlib');

		await expect.element(page.getByRole('row', { name: /qLib/ })).toBeInTheDocument();
		await expect.element(page.getByRole('row', { name: /MOPS/ })).not.toBeInTheDocument();
		await page.getByRole('row', { name: /qLib/ }).click();
		await expect
			.element(page.getByRole('row', { name: /qLib/ }))
			.toHaveAttribute('aria-selected', 'true');
	});

	it('shows and clears the no-results state in map view', async () => {
		stubDiscovery();
		await render(Page);

		const filter = page.getByRole('searchbox', { name: 'Filter plugins or installs' });
		await filter.fill('no-matching-plugin');

		const noResults = page.getByText('No plugins match this filter.', { exact: true });
		await expect.element(noResults).toBeInTheDocument();
		await expect
			.element(page.getByRole('group', { name: 'Plugin activation map' }))
			.toBeInTheDocument();

		await page.getByRole('button', { name: 'Clear filter', exact: true }).click();

		await expect.element(filter).toHaveValue('');
		await expect.element(noResults).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('group', { name: 'Plugin activation map' }))
			.toBeInTheDocument();
	});

	it('shows and clears the no-match filter in table view', async () => {
		stubDiscovery();
		await render(Page);

		await page.getByRole('button', { name: 'Table' }).click();
		const filter = page.getByRole('searchbox', { name: 'Filter plugins or installs' });
		await expect
			.element(page.getByRole('button', { name: 'Clear filter', exact: true }))
			.not.toBeInTheDocument();

		await filter.fill('no-matching-plugin');
		const noMatches = page.getByText('No plugins match this filter.', { exact: true });
		await expect.element(noMatches).toBeInTheDocument();
		await page.getByRole('button', { name: 'Clear filter', exact: true }).click();

		await expect.element(filter).toHaveValue('');
		await expect.element(noMatches).not.toBeInTheDocument();
		await expect.element(page.getByRole('row', { name: /MOPS/ })).toBeInTheDocument();
	});

	it('keeps the empty table state without a clear button when no text filter is active', async () => {
		const emptyLibraryResponse = { ...discoveryResponse, plugins: [], targets: [] };
		stubDiscovery(emptyLibraryResponse);
		await render(Page);

		await expect
			.element(page.getByText('No plugins match this filter.', { exact: true }))
			.not.toBeInTheDocument();
		await page.getByRole('button', { name: 'Table' }).click();

		await expect
			.element(page.getByText('No plugins match this filter.', { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Clear filter', exact: true }))
			.not.toBeInTheDocument();
	});

	it('filters plugin rows by author name', async () => {
		stubDiscovery();
		await render(Page);

		await page.getByRole('button', { name: 'Table' }).click();
		const filter = page.getByRole('searchbox', { name: 'Filter plugins or installs' });
		await filter.fill('toadstorm');

		await expect.element(page.getByRole('row', { name: /MOPS/ })).toBeInTheDocument();
		await expect.element(page.getByRole('row', { name: /qLib/ })).not.toBeInTheDocument();
	});

	it('syncs Git metadata for the selected plugin', async () => {
		stubDiscovery();
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Sync Git', exact: true }))
			.toBeInTheDocument();

		await page.getByRole('button', { name: 'Sync Git', exact: true }).click();
		await expect
			.poll(() => scanRequests.at(-1))
			.toEqual({
				stage: 'git',
				pluginIds: ['package:mops']
			});
		await expect
			.element(page.getByRole('img', { name: 'Git synced just now', exact: true }))
			.toBeInTheDocument();

		await page.getByRole('group', { name: /qLib/ }).click();
		await expect
			.element(page.getByRole('button', { name: 'Sync Git', exact: true }))
			.not.toBeInTheDocument();
		await page.getByRole('group', { name: /SideFX packages/ }).click();
		await expect
			.element(page.getByRole('button', { name: 'Sync Git', exact: true }))
			.not.toBeInTheDocument();
	});

	it('opens a remote plugin install config in the Configure page', async () => {
		stubDiscovery();
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Install or update MOPS in Configure page' }).click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?repository=https%3A%2F%2Fgithub.com%2Ftoadstorm%2FMOPS&ref=v1.10.0'
			);
	});

	it('stages a remote plugin install config instead of opening an activation dialog', async () => {
		stubDiscovery();
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Install or update MOPS in Configure page' }).click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?repository=https%3A%2F%2Fgithub.com%2Ftoadstorm%2FMOPS&ref=v1.10.0'
			);
		await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
	});

	it('resolves multiple GitHub repositories and hands a candidate to the shared installer', async () => {
		stubDiscovery(discoveryResponse, discoveryResponse);
		await render(DiscoverPage);

		await page.getByRole('tab', { name: 'Resolver' }).click();
		await expect
			.element(page.getByRole('button', { name: 'Resolve repositories', exact: true }))
			.toBeInTheDocument();
		await page
			.getByRole('textbox', { name: 'Public Repository URLs' })
			.fill(
				`${pluginDiscoveryCandidate.repositoryUrl}\nhttps://github.com/example/missing-package`
			);
		await page.getByRole('button', { name: 'Resolve repositories', exact: true }).click();

		await expect
			.element(page.getByRole('tab', { name: 'Resolver 2' }))
			.toHaveAttribute('aria-selected', 'true');
		await expect.element(page.getByText('Houdini Tools', { exact: true })).toBeInTheDocument();
		await expect
			.element(page.getByText('No valid Houdini package manifest was found.', { exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Stage in Configure', exact: true }).click();
		await expect
			.element(page.getByRole('link', { name: 'Configure', exact: true }))
			.toHaveAttribute('href', '/configure');
		await cleanup();
		await render(PluginDiscoveryPage, { mode: 'install' });
		await expect
			.element(page.getByRole('heading', { name: 'Configure Houdini Tools', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		const installButton = page.getByRole('button', { name: 'Install plugin', exact: true });
		await expect.element(installButton).toBeEnabled();
		await new Promise((resolve) => setTimeout(resolve, 400));
		await installButton.click();
		await expect.poll(() => document.querySelector('.apply-config-preview-dialog')).not.toBeNull();
		const previewButton = document.querySelector<HTMLButtonElement>(
			'.apply-config-preview-dialog .dialog-primary-button'
		);
		expect(previewButton).not.toBeNull();
		await previewButton?.click();
		await expect
			.poll(() => installRequests.at(-1))
			.toMatchObject({
				repositoryUrl: pluginDiscoveryCandidate.repositoryUrl,
				packageFile: pluginDiscoveryCandidate.packageFile,
				version: 'v1.2.0',
				installIds: ['install:houdini-21.0-455-test'],
				destinationPath: 'C:/Users/test/Documents/HPM/plugins/houdini-tools'
			});
	});

	it('shows undefined variable warnings in the target row and live editor', async () => {
		const undefinedReferenceResponse = {
			...discoveryResponse,
			targets: discoveryResponse.targets.map((target) =>
				target.pluginId === 'package:mops'
					? {
							...target,
							status: 'warning' as const,
							usesLegacyPath: false,
							note: '',
							undefinedVariableReferences: ['MISSING']
						}
					: target
			)
		} as typeof discoveryResponse;
		stubDiscovery(undefinedReferenceResponse, null, {
			path: 'C:/Users/test/Documents/HPM/plugins/mops',
			config: '$MISSING'
		});
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
		await expect
			.element(
				page.getByText(
					'Package config references undefined variable key: $MISSING. Add the missing key or replace the reference; no reliable autofix is available.',
					{ exact: true }
				)
			)
			.toBeInTheDocument();
		await page
			.getByRole('dialog', { name: 'Undefined variable reference' })
			.getByRole('button', { name: 'Configure', exact: true })
			.click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
			);
	});

	it('shows linked config paths before unlinking and cancels without writing', async () => {
		stubDiscovery();
		const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
		try {
			await render(Page);
			await page.getByText('Remove source…').first().click();
			await page.getByRole('button', { name: 'Unlink configs' }).first().click();
			await expect.poll(() => confirm.mock.calls[0]?.[0]).toContain('C:/packages/MOPS.json');
			expect(confirm.mock.calls[0]?.[0]).toContain('keep the source folder');
			await expect
				.element(page.getByRole('button', { name: 'Delete to Recycle Bin' }).first())
				.toBeEnabled();
			expect(
				vi.mocked(fetch).mock.calls.some(([, init]) => String(init?.body).includes('apply-source'))
			).toBe(false);
		} finally {
			confirm.mockRestore();
		}
	});
	it('refreshes and toggles the selected plugin config', async () => {
		stubDiscovery();
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Rescan plugin configs' }).first().click();
		await expect
			.poll(() => scanRequests.at(-1))
			.toEqual({
				stage: 'plugins',
				pluginIds: ['package:mops']
			});
		await expect
			.element(page.getByText('Plugin configs rescanned', { exact: true }))
			.not.toBeInTheDocument();

		await page.getByRole('button', { name: 'Configure Houdini 21.0' }).click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
			);

		await page.getByRole('button', { name: 'Open JSON config for Houdini 21.0' }).click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toEqual({
				action: 'open-config',
				packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
				pluginId: 'package:mops',
				installId: 'install:houdini-21.0-455-test'
			});
		await expect
			.poll(() => scanRequests.at(-1))
			.toEqual({
				stage: 'plugins',
				pluginIds: ['package:mops']
			});

		await page.getByRole('button', { name: 'Open packages folder for Houdini 21.0' }).click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toEqual({
				action: 'open-package-folder',
				pluginId: 'package:mops',
				installId: 'install:houdini-21.0-455-test'
			});

		await page
			.getByRole('button', {
				name: 'Open plugin folder for MOPS at C:/Users/test/Desktop/DCC/MOPS'
			})
			.click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toEqual({
				action: 'open-source',
				pluginId: 'package:mops',
				sourcePath: 'C:/Users/test/Desktop/DCC/MOPS'
			});
		await expect
			.element(page.getByRole('button', { name: 'Edit MOPS config for Houdini 21.0', exact: true }))
			.toBeInTheDocument();
		await page
			.getByRole('button', { name: 'Edit MOPS config for Houdini 21.0', exact: true })
			.click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
			);

		holdPluginAction = true;
		await page
			.getByRole('button', {
				name: 'Open plugin folder for MOPS at C:/Users/test/Desktop/DCC/MOPS'
			})
			.click();
		await expect
			.element(page.getByRole('button', { name: 'Rescan plugin configs', exact: true }).first())
			.toBeInTheDocument();
		releasePluginAction?.();
		holdPluginAction = false;

		await page.getByRole('button', { name: 'Disable plugin for Houdini 21.0' }).click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toEqual({
				action: 'set-enabled',
				packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS.json',
				pluginId: 'package:mops',
				installId: 'install:houdini-21.0-455-test',
				enabled: false
			});
		await expect
			.poll(() => scanRequests.at(-1))
			.toEqual({
				stage: 'plugins',
				pluginIds: ['package:mops']
			});
		await expect
			.element(page.getByText('MOPS disabled for the selected Houdini install.', { exact: true }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Enable plugin for Houdini 21.0' }))
			.toBeInTheDocument();
	});

	it('lists multiple target issues in the issue dialog', async () => {
		const multipleIssueResponse = {
			...discoveryResponse,
			targets: [
				...discoveryResponse.targets.map((target) =>
					target.pluginId === 'package:mops'
						? {
								...target,
								status: 'warning' as const,
								issues: [
									'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops',
									'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops'
								],
								pathAliasConflict: {
									hpathUsedAsVariable: true,
									houdiniPathUsedAsVariable: false
								}
							}
						: target
				),
				{
					...discoveryResponse.targets[0],
					status: 'warning' as const,
					issues: [
						'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops',
						'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops'
					],
					pathAliasConflict: {
						hpathUsedAsVariable: true,
						houdiniPathUsedAsVariable: false
					}
				}
			]
		} as typeof discoveryResponse;
		stubDiscovery(multipleIssueResponse);
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Multiple issues' }))
			.toBeInTheDocument();
		await expect
			.element(
				page.getByText(
					'Package config references removed HPM source: C:/Users/test/Documents/HPM/plugins/mops',
					{ exact: true }
				)
			)
			.toBeInTheDocument();
		await expect
			.element(
				page.getByText('Config uses deprecated path key.', {
					exact: true
				})
			)
			.toBeInTheDocument();
		await expect
			.element(
				page.getByText(
					'Package config defines both hpath and HOUDINI_PATH; HOUDINI_PATH is not used as a variable dependency, so remove HOUDINI_PATH and keep hpath.',
					{ exact: true }
				)
			)
			.toBeInTheDocument();
	});

	it('requires a choice when both path aliases are variable dependencies', async () => {
		const aliasConflictResponse = {
			...discoveryResponse,
			targets: discoveryResponse.targets.map((target) =>
				target.pluginId === 'package:mops'
					? {
							...target,
							status: 'warning' as const,
							usesLegacyPath: false,
							pathAliasConflict: {
								hpathUsedAsVariable: true,
								houdiniPathUsedAsVariable: true
							},
							issues: [
								'Package config defines both hpath and HOUDINI_PATH, and both are used as variable dependencies; choose which alias to keep.'
							]
						}
					: target
			)
		} as typeof discoveryResponse;
		stubDiscovery(aliasConflictResponse);
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
		await page.getByRole('button', { name: 'Configure', exact: true }).click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
			);
	});

	it('reports when neither path alias is a variable dependency', async () => {
		const unusedAliasResponse = {
			...discoveryResponse,
			targets: discoveryResponse.targets.map((target) =>
				target.pluginId === 'package:mops'
					? {
							...target,
							status: 'warning' as const,
							usesLegacyPath: false,
							pathAliasConflict: {
								hpathUsedAsVariable: false,
								houdiniPathUsedAsVariable: false
							},
							issues: [
								'Package config defines both hpath and HOUDINI_PATH; neither alias is used as a variable dependency, so choose which alias to keep.'
							]
						}
					: target
			)
		} as typeof discoveryResponse;
		stubDiscovery(unusedAliasResponse);
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Open issue list for Houdini 21.0' }).click();
		await expect
			.element(
				page.getByText(
					'Package config defines both hpath and HOUDINI_PATH; neither alias is used as a variable dependency, so choose which alias to keep.',
					{ exact: true }
				)
			)
			.toBeInTheDocument();
		await expect
			.element(
				page.getByText(
					'Package config defines both hpath and HOUDINI_PATH; hpath is not used as a variable dependency, so remove hpath and keep HOUDINI_PATH.',
					{ exact: true }
				)
			)
			.not.toBeInTheDocument();
	});

	it('opens either config by path when the same plugin has two files in one build', async () => {
		const sourceFixResponse = {
			...discoveryResponse,
			targets: [
				...discoveryResponse.targets,
				{
					...discoveryResponse.targets[0],
					installId: 'install:houdini-21.0-455-test',
					packageFile: 'MOPS-copy.json',
					packagePath: 'C:/Users/test/Documents/houdini21.0/packages/MOPS-copy.json',
					sourcePaths: ['C:/Users/test/Desktop/DCC/MOPS'],
					status: 'enabled' as const
				}
			]
		} as typeof discoveryResponse;
		stubDiscovery(sourceFixResponse);
		await render(Page);

		await expect
			.element(page.getByRole('status', { name: 'Houdini Installs: Ready', exact: true }))
			.toBeInTheDocument();
		const card = page.getByRole('region', { name: 'Houdini 21.0 configs' });
		await expect.element(card).toHaveTextContent('2 configs');
		await expect.element(card.getByText('MOPS-copy.json', { exact: true })).toBeVisible();
		await card.getByRole('button', { name: 'Configure Houdini 21.0 · MOPS.json · 455' }).click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS.json'
			);
		await page
			.getByRole('button', { name: 'Configure Houdini 21.0 · MOPS-copy.json · 455' })
			.click();
		await expect
			.poll(() => navigationMocks.goto)
			.toHaveBeenCalledWith(
				'/configure?pluginId=package%3Amops&installId=install%3Ahoudini-21.0-455-test&packageFile=MOPS-copy.json&packagePath=C%3A%2FUsers%2Ftest%2FDocuments%2Fhoudini21.0%2Fpackages%2FMOPS-copy.json'
			);
	});
});

it('keeps hconfig diagnostics compact and prevents opening a missing config', async () => {
	stubDiscovery({
		...discoveryResponse,
		installs: discoveryResponse.installs.map((i) => ({
			...i,
			diagnostics: ['WARNING: verbose output from hconfig']
		})),
		targets: discoveryResponse.targets.map((t) =>
			t.pluginId === 'package:mops' ? { ...t, status: 'missing' as const } : t
		)
	});
	await render(Page);
	await page
		.getByRole('group', { name: /Houdini 21.0, / })
		.first()
		.click();
	await expect.element(page.getByText('1 warning, 0 errors')).toBeVisible();
	await expect.element(page.getByText(/verbose output from hconfig/)).not.toBeInTheDocument();
	await expect.element(page.getByRole('button', { name: /Open config file MOPS/ })).toBeDisabled();
});

it('shows feedback while opening the hconfig directory', async () => {
	stubDiscovery();
	await render(Page);
	await page
		.getByRole('group', { name: /Houdini 21.0, / })
		.first()
		.click();
	holdPluginAction = true;
	const button = page.getByRole('button', { name: 'Open hconfig folder' });
	await button.click();
	await expect.element(button).toBeDisabled();
	await expect.element(button).toHaveAttribute('aria-busy', 'true');
	await expect.element(page.getByText('Opening folder…')).not.toBeInTheDocument();
	await expect
		.poll(() => pluginActionRequests.at(-1))
		.toMatchObject({ action: 'open-path', path: discoveryResponse.installs[0].hconfig });
	releasePluginAction?.();
	await expect.element(button).toBeEnabled();
});

it('copies install paths separately from opening directories and hconfig output', async () => {
	stubDiscovery({
		...discoveryResponse,
		installs: discoveryResponse.installs.map((i) => ({ ...i, hconfigOutput: 'Test log' }))
	});
	const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
	try {
		await render(Page);
		await page
			.getByRole('group', { name: /Houdini 21.0, / })
			.first()
			.click();
		for (const [label, path] of [
			['HFS', 'C:/Program Files/Side Effects Software/Houdini 21.0.455'],
			['User preferences', 'C:/Users/test/Documents/houdini21.0'],
			['user package root', 'C:/Users/test/Documents/houdini21.0/packages'],
			['hconfig folder', 'C:/Program Files/Side Effects Software/Houdini 21.0.455/bin']
		]) {
			await page.getByRole('button', { name: 'Copy ' + label }).click();
			expect(copy).toHaveBeenLastCalledWith(path);
		}
		expect(pluginActionRequests).toEqual([]);
		await page.getByRole('button', { name: 'Open HFS folder' }).click();
		await expect
			.poll(() => pluginActionRequests.at(-1))
			.toMatchObject({ action: 'open-path', path: discoveryResponse.installs[0].hfs });
		await page.getByRole('button', { name: /Show hconfig output/ }).click();
		await expect.element(page.getByRole('dialog', { name: 'hconfig output' })).toBeVisible();
	} finally {
		copy.mockRestore();
	}
});

it('groups repeated hconfig issues and restores the global filters on reopen', async () => {
	const log =
		'WARNING: OCIO is already loaded\nWARNING: missing folder\nWarning: missing folder\nERROR: invalid value\nFATAL: cannot load\nERROR: unknown identifier hpm\nWARNING: Unsupported value 0';
	stubDiscovery({
		...discoveryResponse,
		installs: discoveryResponse.installs.map((i) => ({ ...i, hconfigOutput: log }))
	});
	await render(Page);
	await page
		.getByRole('group', { name: /Houdini 21.0, / })
		.first()
		.click();
	await expect.element(page.getByText('· 3 suppressed')).toBeVisible();
	const open = page.getByRole('button', { name: /Show hconfig output/ });
	await open.click();
	const dialog = page.getByRole('dialog', { name: 'hconfig output' });
	const issues = dialog.getByRole('complementary', { name: 'hconfig issues' });
	await expect.element(issues.getByText('2 warnings, 2 errors')).toBeVisible();
	await expect
		.element(issues.getByRole('button', { name: /Warning ×2 missing folder/ }))
		.toBeVisible();
	await expect
		.element(dialog.getByText('WARNING: OCIO is already loaded'))
		.not.toHaveStyle({ color: 'rgb(250, 204, 21)' });
	await expect
		.element(dialog.getByText('ERROR: invalid value'))
		.toHaveStyle({ color: 'rgb(255, 129, 129)' });
	expect(dialog.element().querySelector('pre')?.textContent).toBe(log);
	await expect
		.element(issues.getByRole('checkbox', { name: /Variable overwritten/ }))
		.toBeVisible();
	await issues.getByRole('button', { name: 'Show all' }).click();
	await expect.element(issues.getByText('4 warnings, 3 errors')).toBeVisible();
	await issues.getByRole('button', { name: 'Clear all' }).click();
	await expect.element(issues.getByText('2 warnings, 2 errors')).toBeVisible();
	await issues.getByRole('button', { name: 'Show all' }).click();
	await issues.getByRole('button', { name: 'Reset to global settings' }).click();
	await expect.element(issues.getByText('2 warnings, 2 errors')).toBeVisible();
	await issues.getByRole('checkbox', { name: /OCIO/ }).click();
	await expect
		.element(dialog.getByText('WARNING: OCIO is already loaded'))
		.toHaveStyle({ color: 'rgb(250, 204, 21)' });
	await expect.element(issues.getByText('3 warnings, 2 errors')).toBeVisible();
	await issues.getByRole('checkbox', { name: /Unknown identifier/ }).click();
	await expect.element(issues.getByText('3 warnings, 3 errors')).toBeVisible();
	await issues.getByRole('checkbox', { name: /Unsupported value/ }).click();
	await expect.element(issues.getByText('4 warnings, 3 errors')).toBeVisible();
	await dialog.getByRole('button', { name: 'Close hconfig output' }).click();
	await expect.element(page.getByText('2 warnings, 2 errors')).toBeVisible();
	await open.click();
	await expect.element(issues.getByText('2 warnings, 2 errors')).toBeVisible();
});

it('counts healthy config files once across builds and exposes missing source details', async () => {
	const target = {
		...discoveryResponse.targets[0],
		usesLegacyPath: false,
		note: '',
		status: 'enabled' as const
	};
	const install = { ...discoveryResponse.installs[0], id: 'build2', build: '456' };
	stubDiscovery({
		...discoveryResponse,
		installs: [...discoveryResponse.installs, install],
		targets: [
			target,
			{ ...target, installId: install.id },
			{
				...target,
				packagePath: 'C:/packages/Old.json',
				packageFile: 'Old.json',
				status: 'missing',
				stalePaths: ['C:/old/MOPS'],
				note: 'Cannot find old checkout'
			}
		]
	} as typeof discoveryResponse);
	await render(Page);
	await expect.element(page.getByRole('img', { name: '1 working config' })).toBeVisible();
	await expect
		.element(page.getByRole('heading', { name: /Houdini 21.0.*configs/ }))
		.not.toHaveClass(/unhealthy/);
	await page.getByRole('button', { name: /Show source issues for C:.*old/ }).click();
	expect(page.getByRole('dialog', { name: 'Source issues' }).element().matches(':modal')).toBe(
		true
	);
	await expect
		.element(
			page.getByRole('dialog', { name: 'Source issues' }).getByText('Cannot find old checkout')
		)
		.toBeVisible();
});

it('shows Configure diagnostics for enabled targets without a legacy issue kind', async () => {
	const message = 'This file contains legacy HPM metadata. New configs omit it.';
	const mops = discoveryResponse.targets[0];
	if (!mops.sourcePaths) throw new Error('Expected a local MOPS fixture');
	const target = { ...mops, usesLegacyPath: false, note: message, issues: [message] };
	stubDiscovery({ ...discoveryResponse, targets: [target] });
	await render(Page);
	await expect.element(page.getByRole('img', { name: '0 working configs' })).toBeVisible();
	await page.getByRole('button', { name: /Open issue list for Houdini/ }).click();
	await expect.element(page.getByText(message, { exact: true })).toBeVisible();
});
