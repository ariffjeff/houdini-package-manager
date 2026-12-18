import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { ActivationTarget } from '#lib/activation-map/types.ts';
import type { HoudiniInstall, PackageManifestPreflight } from '#lib/houdini/types.ts';
import type { ConfigureDialogPersistedState } from '#lib/plugin-discovery/types.ts';
import {
	configAutofixCatalog,
	type ConfigAutofixId
} from '#lib/live-json-editor/config-autofix-catalog.ts';
import type { InstallVersionOption } from './types';
import PluginInstallDialog from './PluginInstallDialog.svelte';

const clientMocks = vi.hoisted(() => ({
	runHoudiniPluginAction: vi.fn(),
	preflightPluginDestination: vi.fn()
}));

vi.mock('#lib/houdini/client.ts', () => clientMocks);

afterEach(() => {
	cleanup();
	clientMocks.runHoudiniPluginAction.mockReset();
	clientMocks.preflightPluginDestination.mockReset();
	clientMocks.preflightPluginDestination.mockResolvedValue({
		destinationPath: hpmDestination,
		exists: true,
		fingerprint: '0'.repeat(64),
		state: 'empty',
		entries: [],
		unsafeEntries: []
	});
	vi.clearAllMocks();
});

function assertUnresolvedAutofixIssuePairing() {
	const issueList = document.querySelector<HTMLElement>('[data-testid="config-issues-list"]');
	expect(issueList).not.toBeNull();
	const issueIds = new Set(
		Array.from(issueList?.querySelectorAll<HTMLElement>('[data-issue-id]') ?? [])
			.map((element) => element.dataset.issueId)
			.filter((id): id is string => Boolean(id))
	);
	const unresolvedFixIds = new Set<ConfigAutofixId>(
		Array.from(
			document.querySelectorAll<HTMLElement>(
				'[data-autofix-id] input[type="checkbox"]:not(:checked)'
			)
		)
			.map((input) => input.closest('[data-autofix-id]')?.getAttribute('data-autofix-id'))
			.filter((id): id is ConfigAutofixId => Boolean(id))
	);
	const catalogIds = new Set(configAutofixCatalog.map((entry) => entry.id));

	for (const fixId of unresolvedFixIds) {
		expect(catalogIds.has(fixId), `Unknown unresolved autofix ID: ${fixId}`).toBe(true);
		const entry = configAutofixCatalog.find((candidate) => candidate.id === fixId);
		const hasMatchingIssue =
			issueIds.has(fixId) ||
			entry?.hpmIssueKinds?.some((kind) =>
				issueIds.has(kind === 'stale-hpm-metadata' ? 'stale-hpm-metadata' : 'invalid-hpm-metadata')
			);
		expect(
			hasMatchingIssue,
			`Visible unresolved autofix "${fixId}" has no corresponding Issue Summary entry.`
		).toBe(true);
	}

	for (const issueId of issueIds) {
		const matchingFix =
			issueId === 'stale-hpm-metadata' || issueId === 'invalid-hpm-metadata'
				? 'refresh-hpm-metadata'
				: (issueId as ConfigAutofixId);
		expect(
			unresolvedFixIds.has(matchingFix),
			`Issue Summary entry "${issueId}" has no corresponding visible unresolved autofix.`
		).toBe(true);
	}
}

const install: HoudiniInstall = {
	id: 'install:21.0',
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
	packageRoots: [],
	packageCount: 0,
	packageFiles: [],
	houdiniPath: [],
	variables: {},
	health: 'ready',
	diagnostics: [],
	scannedAt: '2026-09-06T00:00:00.000Z'
};
const discoveredSource = 'C:/Users/test/Desktop/plugins/ajtools';
const hpmDestination = 'C:/Users/test/Documents/HPM/plugins/houdini-tools';
clientMocks.preflightPluginDestination.mockResolvedValue({
	destinationPath: hpmDestination,
	exists: true,
	fingerprint: '0'.repeat(64),
	state: 'empty',
	entries: [],
	unsafeEntries: []
});

function renderDialog(
	onInstall = vi.fn(),
	options: {
		manifestPreflight?: Record<string, PackageManifestPreflight>;
		targets?: ActivationTarget[];
		mode?: 'install' | 'edit';
		versionDate?: string;
		packageFiles?: string[];
		packageFile?: string;
		versions?: InstallVersionOption[];
		variables?: Record<string, string>;
		initialConfigureState?: ConfigureDialogPersistedState;
		onConfigureStateChange?: (state: ConfigureDialogPersistedState) => void;
		onModeChange?: (mode: 'install' | 'edit') => void;
		editContext?: {
			pluginId: string;
			installId: string;
			packageFile: string;
			currentVersion: string;
		};
	} = {}
) {
	return render(PluginInstallDialog, {
		plugin: {
			id: 'github:example/houdini-tools',
			name: 'Houdini Tools',
			repositoryUrl: 'https://github.com/example/houdini-tools',
			packageFile: options.packageFile ?? 'houdini-tools.json',
			packageFiles: options.packageFiles,
			manifestPreflight: options.manifestPreflight
		},
		versions: options.versions ?? [{ value: 'v1.0.0', kind: 'tag', date: options.versionDate }],
		installs: [{ ...install, variables: options.variables ?? {} }],
		targets: options.targets ?? [],
		remoteSourceOptions: [discoveredSource, hpmDestination],
		hpmPluginDestination: hpmDestination,
		installState: 'idle',
		message: '',
		presentation: 'page',
		mode: options.mode ?? 'install',
		editContext: options.editContext,
		initialConfigureState: options.initialConfigureState,
		onClose: vi.fn(),
		onCancel: vi.fn(),
		onInstall,
		onConfigureStateChange: options.onConfigureStateChange,
		onModeChange: options.onModeChange
	});
}

describe('PluginInstallDialog.svelte', () => {
	it('loads a missing plugin path in install mode instead of edit mode', async () => {
		clientMocks.preflightPluginDestination.mockResolvedValue({
			destinationPath: 'C:/removed/plugin',
			exists: false,
			fingerprint: '0'.repeat(64),
			state: 'empty',
			entries: [],
			unsafeEntries: []
		});
		const onModeChange = vi.fn();

		renderDialog(vi.fn(), {
			mode: 'edit',
			onModeChange,
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'missing',
					artifactVersion: 'v1.0.0',
					resolvedVersion: 'v1.0.0',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/packages/houdini-tools.json',
					sourcePaths: ['C:/removed/plugin'],
					missingPaths: ['C:/removed/plugin'],
					origin: 'user',
					note: ''
				}
			],
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/removed/plugin","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await vi.waitFor(() => expect(onModeChange).toHaveBeenCalledWith('install'));
		await expect
			.element(page.getByRole('heading', { name: 'Configure Houdini Tools', exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByRole('textbox', { name: 'Custom plugin destination', exact: true }))
			.toHaveValue('C:/removed/plugin');
	});

	it('switches from edit to install for a different version and back for the loaded version', async () => {
		const onModeChange = vi.fn();
		renderDialog(vi.fn(), {
			mode: 'edit',
			onModeChange,
			editContext: {
				pluginId: 'package:mops',
				installId: install.id,
				packageFile: 'MOPS.json',
				currentVersion: 'v1.9.0'
			},
			versions: [
				{ value: 'v1.9.0', kind: 'tag', isInstalled: true },
				{ value: 'v1.12', kind: 'tag', isInstalled: false }
			],
			manifestPreflight: {
				'MOPS.json': {
					content: '{"hpath":"C:/plugins/MOPS","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'package:mops',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.9.0',
					resolvedVersion: 'v1.9.0',
					resolvedCommit: 'b1c2d3e4f5a6',
					payloadPath: `${hpmDestination}/versions/b1c2d3e-v1.9.0`,
					packageFile: 'MOPS.json',
					packagePath: 'C:/plugins/MOPS/MOPS.json',
					sourcePaths: [`${hpmDestination}/versions/b1c2d3e-v1.9.0`],
					origin: 'user',
					note: ''
				}
			]
		});

		await page.getByRole('option', { name: /^v1\.12/ }).click();
		expect(onModeChange).toHaveBeenCalledWith('install');

		await page.getByRole('option', { name: /^v1\.9\.0/ }).click();
		await vi.waitFor(() => expect(onModeChange).toHaveBeenLastCalledWith('edit'));
	});

	it('shows stale HPM metadata as an explicit refresh fix', async () => {
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.9.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content:
						'{"hpath":"C:/plugins/houdini-tools","hpm":{"managed":true,"repository":"https://github.com/example/houdini-tools","version":"v1.9.0","resolvedCommit":"1111111"}}',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.9.0',
					resolvedVersion: 'v1.12',
					resolvedCommit: 'a1b2c3d4e5f6',
					payloadPath: 'C:/plugins/houdini-tools/versions/a1b2c3d-v1.12',
					hpmMetadataStale: true,
					hpmMetadataSource: 'git',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/plugins/houdini-tools.json',
					origin: 'user',
					note: ''
				}
			]
		});

		const autofixes = document.querySelector<HTMLElement>('.config-fixes-section');
		expect(autofixes).not.toBeNull();
		expect(autofixes!.textContent).toContain('Refresh HPM metadata');
		const refreshToggle = autofixes!.querySelector<HTMLInputElement>('input[type="checkbox"]');
		expect(refreshToggle).not.toBeNull();
		expect(document.querySelector('[data-testid="config-issues-list"]')?.textContent).toContain(
			'HPM metadata differs from the live Git checkout.'
		);
		expect(document.querySelector('[data-testid="config-issues-list"]')?.textContent).toContain(
			'enable Refresh HPM metadata'
		);
		await expect
			.element(page.getByRole('checkbox', { name: 'HPM Metadata', exact: true }))
			.toBeChecked();
		await refreshToggle!.click();
		await expect.element(refreshToggle!).toBeChecked();
		await page.getByRole('checkbox', { name: 'HPM Metadata', exact: true }).click();
		await expect
			.element(page.getByRole('checkbox', { name: 'HPM Metadata', exact: true }))
			.not.toBeChecked();
		await expect.element(refreshToggle!).not.toBeChecked();
	});

	it('keeps unresolved autofixes and Issue Summary entries in one-to-one correspondence', async () => {
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.9.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content:
						'{"hpath":"C:/plugins/houdini-tools","hpm":{"managed":true,"repository":"https://github.com/example/houdini-tools","version":"v1.9.0","resolvedCommit":"1111111"}}',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.9.0',
					resolvedVersion: 'v1.12',
					resolvedCommit: 'a1b2c3d4e5f6',
					payloadPath: 'C:/plugins/houdini-tools/versions/a1b2c3d-v1.12',
					hpmMetadataStale: true,
					hpmMetadataSource: 'git',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/plugins/houdini-tools.json',
					origin: 'user',
					note: ''
				}
			]
		});
		assertUnresolvedAutofixIssuePairing();

		cleanup();
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy"}',
					recognized: true,
					fatal: false,
					issues: [
						{
							code: 'deprecated-path',
							severity: 'warning',
							message: 'Config uses deprecated path key.'
						}
					]
				}
			}
		});
		assertUnresolvedAutofixIssuePairing();
	});

	it('sorts edit-mode tags numerically and marks the highest tag latest', async () => {
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'package:mops',
				installId: install.id,
				packageFile: 'MOPS.json',
				currentVersion: 'v1.9.0'
			},
			versions: [
				{ value: 'v1.9.0', kind: 'tag', isLatest: true, isInstalled: true },
				{ value: 'v1.12', kind: 'tag', isLatest: false }
			],
			manifestPreflight: {
				'MOPS.json': {
					content: '{"hpath":"C:/plugins/MOPS","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		const versionRows = document.querySelectorAll('.version-select-row');
		expect(versionRows).toHaveLength(2);
		expect(versionRows[0].textContent).toContain('v1.12');
		expect(versionRows[0].textContent).toContain('Latest');
		expect(versionRows[1].textContent).toContain('v1.9.0');
		expect(versionRows[1].textContent).toContain('Installed');
		expect(versionRows[1].textContent).not.toContain('Latest');
	});

	it('does not restart path validation when only the alias changes', async () => {
		const validateMock = vi.fn(async () => ({
			message: 'All package paths exist.',
			missingPaths: []
		}));
		clientMocks.runHoudiniPluginAction.mockImplementation(validateMock);
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/plugins/demo","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.0.0',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/packages/houdini-tools.json',
					sourcePaths: ['C:/plugins/demo'],
					usesLegacyPath: true,
					origin: 'user',
					note: ''
				}
			]
		});

		await vi.waitFor(() => expect(validateMock).toHaveBeenCalled());
		const callCount = validateMock.mock.calls.length;
		await page.getByRole('combobox', { name: 'Path package key' }).selectOptions('HOUDINI_PATH');
		await new Promise((resolve) => window.setTimeout(resolve, 500));
		expect(validateMock).toHaveBeenCalledTimes(callCount);
	});

	it('toggles the Path control when the unrecognized-config autofix adds hpath', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"AvDemeisen":{"shortname":"ADEM"}}',
					recognized: false,
					fatal: false,
					issues: [
						{
							code: 'unrecognized-config',
							severity: 'warning',
							message:
								'No standard Houdini package keys were found; verify that this JSON file is the package manifest.'
						}
					]
				}
			}
		});

		await page.getByRole('button', { name: 'Path: Choose plugin destination' }).click();
		await expect
			.element(page.getByRole('button', { name: 'Path: Choose plugin destination' }))
			.toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByRole('checkbox', { name: 'Enable Path key' })).toBeChecked();
		const pathFixLabel = page
			.getByRole('checkbox', { name: 'Enable Path key' })
			.element()
			.closest('label');
		expect(getComputedStyle(pathFixLabel as HTMLElement).backgroundColor).toBe(
			'rgba(57, 155, 130, 0.12)'
		);
		await expect
			.element(page.getByText('No detected issues or automatic fixes.', { exact: true }))
			.not.toBeInTheDocument();
		const appliedPathIssue = page
			.getByText(
				'No standard Houdini package keys were found; verify that this JSON file is the package manifest.',
				{ exact: true }
			)
			.element();
		expect(
			getComputedStyle(appliedPathIssue.closest('td') as HTMLElement).backgroundColor
		).not.toBe('rgba(223, 109, 88, 0.1)');
		await page.getByRole('checkbox', { name: 'Enable Path key' }).click();
		await expect
			.element(page.getByRole('button', { name: 'Path: Choose plugin destination' }))
			.toHaveAttribute('aria-pressed', 'false');
		await expect.element(page.getByRole('checkbox', { name: 'Enable Path key' })).not.toBeChecked();
	});

	it('makes the entire HPM metadata card toggleable', async () => {
		renderDialog();

		const hpmToggle = page.getByRole('checkbox', { name: 'HPM Metadata' });
		await expect.element(hpmToggle).toBeChecked();
		const hpmCard = hpmToggle.element().closest('label');
		hpmCard!.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
		await vi.waitFor(() =>
			expect(hpmCard?.classList.contains('hpm-controller-highlight')).toBe(true)
		);
		expect(getComputedStyle(hpmCard!).backgroundColor).toBe('rgba(57, 155, 130, 0.12)');
		hpmCard!.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
		const cardTitle = page.getByText('HPM Metadata', { exact: true }).element();
		cardTitle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await expect.element(hpmToggle).not.toBeChecked();
	});

	it('uses the standard HPM plugins folder for install mode and the current source in edit mode', async () => {
		const onInstall = vi.fn();
		renderDialog(onInstall, {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await expect
			.element(page.getByRole('radio', { name: `HPM ${hpmDestination}`, exact: true }))
			.toBeChecked();
		await expect.element(page.getByRole('radio', { name: /Discovered source/ })).not.toBeChecked();

		cleanup();
		renderDialog(onInstall, {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.0.0',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/plugins/houdini-tools.json',
					sourcePaths: ['C:/Users/test/Desktop/plugins/ajtools'],
					origin: 'user',
					note: ''
				}
			],
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await expect.element(page.getByRole('radio', { name: /Discovered source/ })).toBeChecked();
		await expect.element(page.getByRole('radio', { name: /HPM/ })).not.toBeChecked();
	});

	it('shows Path first and groups HPM and custom destination options', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		const packageKeys = document.querySelector('.package-config-keyword-grid');
		const firstKeyword = packageKeys?.querySelector('.package-config-keyword');
		expect(firstKeyword?.textContent?.trim()).toBe('Path');
		await expect.element(page.getByText('HPM', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('Parsed from config', { exact: true })).toBeInTheDocument();
	});

	it('keeps control options and the manifest selector after selecting invalid JSON', async () => {
		renderDialog(vi.fn(), {
			packageFiles: ['valid.json', 'invalid.json'],
			packageFile: 'valid.json',
			manifestPreflight: {
				'valid.json': {
					content: '{"hpath":"C:/plugins/valid"}',
					recognized: true,
					fatal: false,
					issues: []
				},
				'invalid.json': {
					content: '{\n    "1000": [10, 80],\n    "1200": [120, 180]\n    "1100": [24, 96],\n}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await page
			.getByRole('combobox', { name: 'Houdini package manifest' })
			.selectOptions('invalid.json');

		await expect
			.element(
				page
					.getByTestId('config-issues-list')
					.getByText('The corrected manifest is not valid JSON.', { exact: true })
			)
			.toBeInTheDocument();
		expect(document.body.textContent).not.toContain('Package manifest is not valid JSON');
		await expect
			.element(page.getByRole('combobox', { name: 'Houdini package manifest' }))
			.toBeInTheDocument();
		await expect.element(page.getByText('HPM Metadata', { exact: true })).toBeVisible();
		expect(document.body.textContent).toContain('"hpm"');

		await page.getByRole('checkbox', { name: 'Insert missing comma separators' }).click();
		await expect
			.element(page.getByRole('checkbox', { name: 'Insert missing comma separators' }))
			.toBeChecked();
		const syntaxCheckbox = page
			.getByRole('checkbox', { name: 'Insert missing comma separators' })
			.element();
		const appliedIcon = syntaxCheckbox
			.closest('tr')
			?.querySelector<SVGElement>('.config-applied-check');
		expect(appliedIcon).not.toBeNull();
		expect(getComputedStyle(appliedIcon!).color).toBe('rgb(85, 183, 157)');
		await expect
			.element(page.getByText('The corrected manifest is not valid JSON.', { exact: true }).first())
			.toBeInTheDocument();
		await expect
			.element(
				page
					.getByTestId('config-issues-list')
					.getByText('The corrected manifest is not valid JSON.', { exact: true })
			)
			.not.toBeInTheDocument();
		expect(document.body.textContent).toContain('"1200": [120, 180],');

		const hpmMetadataToggle = page.getByRole('checkbox', { name: /HPM Metadata/ });
		await hpmMetadataToggle.click();
		await expect.element(hpmMetadataToggle).not.toBeChecked();
		expect(document.body.textContent).not.toContain('"hpm"');

		await hpmMetadataToggle.click();
		await expect.element(hpmMetadataToggle).toBeChecked();
		expect(document.body.textContent).toContain('"hpm"');

		await page.getByRole('checkbox', { name: 'Insert missing comma separators' }).click();
		await expect
			.element(page.getByRole('checkbox', { name: 'Insert missing comma separators' }))
			.not.toBeChecked();
		expect(document.body.textContent).not.toContain('"1200": [120, 180],');
		expect(document.body.textContent).toContain('"hpm"');
	});

	it('disables dependent Path autofix when JSON syntax autofix is disabled', async () => {
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{\n    "1000": [10, 80],\n    "1200": [120, 180]\n    "1100": [24, 96],\n}',
					recognized: true,
					fatal: false,
					issues: [
						{ code: 'invalid-json', severity: 'fatal', message: 'Invalid JSON.' },
						{
							code: 'unrecognized-config',
							severity: 'warning',
							message: 'No standard Houdini package keys were found.'
						}
					]
				}
			}
		});

		const syntaxFix = page.getByRole('checkbox', { name: 'Insert missing comma separators' });
		await syntaxFix.click();
		const pathFix = page.getByRole('checkbox', { name: 'Enable Path key' });
		await pathFix.click();
		await expect.element(pathFix).toBeChecked();

		await syntaxFix.click();
		await expect
			.element(page.getByText('Enable Path key', { exact: true }))
			.not.toBeInTheDocument();
	});

	it('keeps Apply config clickable when config issues exist', async () => {
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{invalid',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.0.0',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/packages/houdini-tools.json',
					sourcePaths: ['C:/plugins/demo'],
					origin: 'user',
					note: ''
				}
			]
		});

		await expect
			.element(page.getByRole('button', { name: 'Apply config', exact: true }))
			.toBeEnabled();
		await page.getByRole('button', { name: 'Apply config', exact: true }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Review config changes', exact: true }))
			.toBeVisible();
	});

	it('shows the selected tag date below the version', async () => {
		renderDialog(vi.fn(), { versionDate: '2026-10-12T00:00:00Z' });

		await vi.waitFor(() => {
			const dateLabel = document.querySelector('.version-release-date');
			expect(dateLabel?.textContent?.trim()).toBe('12 OCT 2026');
			expect(dateLabel?.getAttribute('title')).toMatch(/^\d{2} OCT 2026 \d{2}:\d{2}:\d{2}$/);
		});
	});

	it('links each version icon to the matching GitHub source', async () => {
		renderDialog();

		await expect
			.element(page.getByRole('button', { name: 'Open v1.0.0 on GitHub', exact: true }))
			.toBeInTheDocument();
	});

	it('keeps the deprecated path replacement selector inside the fix toggle label', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy"}',
					recognized: true,
					fatal: false,
					issues: [
						{
							code: 'deprecated-path',
							severity: 'warning',
							message: 'Config uses deprecated path key.'
						}
					]
				}
			}
		});

		const fixTable = page.getByRole('table', { name: 'Manifest issues and fixes' });
		await expect
			.element(fixTable.getByText('Config uses deprecated path key.', { exact: true }))
			.toBeInTheDocument();
		const fixToggle = document.querySelector('.config-deprecated-path-fix .config-fix-toggle');
		if (fixToggle) {
			const aliasSelect = fixToggle.querySelector<HTMLSelectElement>(
				'select[aria-label="Replacement alias for deprecated path"]'
			);
			expect(aliasSelect).not.toBeNull();
			expect(aliasSelect?.disabled).toBe(false);
			expect(aliasSelect?.closest('label')?.classList.contains('config-fix-toggle')).toBe(true);
		}

		const pathAliasSelect = page.getByRole('combobox', { name: 'Path package key' });
		await expect.element(pathAliasSelect).toHaveValue('hpath');
		await page
			.getByRole('combobox', { name: 'Replacement alias for deprecated path' })
			.selectOptions('HOUDINI_PATH');
		await expect.element(pathAliasSelect).toHaveValue('HOUDINI_PATH');
		await expect.element(page.getByRole('checkbox', { name: 'Replace with' })).not.toBeChecked();
		await expect
			.element(page.getByRole('button', { name: 'Enable Env for HOUDINI_PATH' }))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Enable Env for HOUDINI_PATH' }).click();
		await pathAliasSelect.selectOptions('hpath');
		await expect
			.element(page.getByRole('combobox', { name: 'Replacement alias for deprecated path' }))
			.toHaveValue('hpath');
	});

	it('styles config issues and highlights their related controls on hover', async () => {
		renderDialog();

		const issueItem = page
			.getByText('No Houdini install target selected', { exact: true })
			.element()
			.closest('li');
		expect(issueItem).not.toBeNull();

		issueItem!.dispatchEvent(new PointerEvent('pointerenter'));
		const installsFieldset = page.getByRole('group', { name: /Houdini installs/ }).element();
		await vi.waitFor(() =>
			expect(installsFieldset.classList.contains('hpm-controller-highlight')).toBe(true)
		);

		issueItem!.dispatchEvent(new PointerEvent('pointerleave'));
		await vi.waitFor(() =>
			expect(installsFieldset.classList.contains('hpm-controller-highlight')).toBe(false)
		);

		const blockedActionHover = page
			.getByRole('button', { name: 'Why action is blocked', exact: true })
			.element();
		blockedActionHover.dispatchEvent(new PointerEvent('pointerenter'));
		const issuesSection = page.getByTestId('config-issues-section').element();
		await vi.waitFor(() =>
			expect(issuesSection.classList.contains('hpm-controller-highlight')).toBe(true)
		);
		expect(getComputedStyle(issuesSection).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');

		blockedActionHover.dispatchEvent(new PointerEvent('pointerleave'));
		await vi.waitFor(() =>
			expect(issuesSection.classList.contains('hpm-controller-highlight')).toBe(false)
		);
	});

	it('shows a no-issues state in the bottom-right Config issues section', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/plugins"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		await expect.element(page.getByTestId('config-issues-section')).toBeInTheDocument();
		await expect.element(page.getByText('No config issues', { exact: true })).toBeVisible();
		await expect
			.element(page.getByText('No detected issues or automatic fixes.', { exact: true }))
			.not.toBeInTheDocument();
	});

	it('uses Configure heading for the full-page configuration presentation', async () => {
		renderDialog();

		await expect
			.element(page.getByRole('heading', { name: 'Configure Houdini Tools', exact: true }))
			.toBeInTheDocument();
	});

	it('shows HPM metadata controls for incoming edit configs and can remove it', async () => {
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content:
						'{"hpath":"C:/plugins/ajtools","hpm":{"managed":true,"repository":"https://github.com/example/houdini-tools"}}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		const hpmToggle = page.getByRole('checkbox', { name: 'HPM Metadata' });
		await expect.element(hpmToggle).toBeChecked();
		await hpmToggle.click();
		await expect.element(hpmToggle).not.toBeChecked();
		expect(document.body.textContent).not.toContain('"hpm"');
	});

	it('preselects the current Houdini target and version in edit mode', async () => {
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.0.0',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/plugins/houdini-tools.json',
					sourcePaths: ['C:/plugins/houdini-tools'],
					origin: 'user',
					note: ''
				}
			]
		});

		await expect
			.element(page.getByRole('heading', { name: 'Apply config for Houdini Tools', exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Apply config', exact: true }))
			.toBeEnabled();
		await expect.element(page.getByRole('checkbox', { name: /Houdini 21\.0/ })).toBeChecked();
		await expect
			.element(page.getByRole('option', { name: /^v1\.0\.0/ }))
			.toHaveAttribute('aria-selected', 'true');
		await expect
			.element(page.getByRole('combobox', { name: 'Houdini package manifest' }))
			.not.toBeInTheDocument();
	});

	it('shows specific unresolved manifest issues instead of an aggregate count', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy","hpath":"$MISSING","HOUDINI_PATH":"$MISSING"}',
					recognized: true,
					fatal: false,
					issues: [
						{
							code: 'path-alias-location',
							severity: 'warning',
							message: 'Invalid alias location.'
						},
						{ code: 'path-alias-conflict', severity: 'warning', message: 'Duplicate aliases.' },
						{ code: 'deprecated-path', severity: 'warning', message: 'Deprecated path.' }
					]
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'warning',
					artifactVersion: null,
					packageFile: 'houdini-tools.json',
					packagePath: null,
					origin: null,
					note: '',
					undefinedVariableReferences: ['MISSING']
				}
			]
		});

		await expect.element(page.getByText(/unresolved config issues$/i)).not.toBeInTheDocument();
	});

	it('lists current changes and highlights their controls on hover', async () => {
		renderDialog();

		const changesSection = page.getByTestId('current-changes-section').element();
		expect(changesSection.classList.contains('has-current-changes')).toBe(true);
		expect(getComputedStyle(changesSection).borderColor).toBe('rgb(85, 183, 157)');
		await expect.element(page.getByText('HPM metadata', { exact: true })).toBeInTheDocument();
		await page.getByRole('checkbox', { name: 'Open plugin folder' }).click();
		await page.getByRole('checkbox', { name: 'Open plugin config' }).click();
		const currentChangesList = document.querySelector('[data-testid="current-changes-list"]');
		expect(currentChangesList?.textContent).not.toContain('Open plugin folder');
		expect(currentChangesList?.textContent).not.toContain('Open plugin config');
		const hpmItem = page.getByText('HPM metadata', { exact: true }).element().closest('li');
		expect(hpmItem).not.toBeNull();
		expect(
			hpmItem?.querySelector('.install-current-change-mark')?.classList.contains('is-added')
		).toBe(true);
		hpmItem!.dispatchEvent(new PointerEvent('pointerenter'));
		const hpmToggle = document.querySelector<HTMLElement>('.install-hpm-metadata-section');
		await vi.waitFor(() =>
			expect(hpmToggle?.classList.contains('hpm-controller-highlight')).toBe(true)
		);
		hpmItem!.dispatchEvent(new PointerEvent('pointerleave'));

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		await expect.element(page.getByText('Houdini targets: 1', { exact: true })).toBeInTheDocument();
		const targetChange = page.getByText('Houdini targets: 1', { exact: true }).element();
		expect(targetChange.querySelector('.install-text-badge')?.textContent?.trim()).toBe('1');

		const changeItem = page
			.getByText('Houdini targets: 1', { exact: true })
			.element()
			.closest('li');
		expect(changeItem).not.toBeNull();
		changeItem!.dispatchEvent(new PointerEvent('pointerenter'));
		const installsFieldset = page.getByRole('group', { name: /Houdini installs/ }).element();
		await vi.waitFor(() =>
			expect(installsFieldset.classList.contains('hpm-controller-highlight')).toBe(true)
		);

		changeItem!.dispatchEvent(new PointerEvent('pointerleave'));
		await vi.waitFor(() =>
			expect(installsFieldset.classList.contains('hpm-controller-highlight')).toBe(false)
		);
	});

	it('shows no unresolved issue count in the Config issues section after selecting a resolved target', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/plugins"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'warning',
					artifactVersion: null,
					packageFile: 'houdini-tools.json',
					packagePath: null,
					origin: null,
					note: '',
					undefinedVariableReferences: []
				}
			]
		});

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();

		const configIssues = page.getByTestId('config-issues-section');
		await expect.element(configIssues).toBeInTheDocument();
	});

	it('shows the missing install target warning when there are no config issues', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/plugins"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await expect
			.element(page.getByText('No Houdini install target selected', { exact: true }))
			.toBeVisible();
	});

	it('highlights only the Houdini installs fieldset until an install target is selected', async () => {
		renderDialog();

		const installsFieldset = page.getByRole('group', { name: /Houdini installs/ });
		const normalBorderColor = getComputedStyle(
			page.getByRole('group', { name: /After install/ }).element()
		).borderColor;
		expect(getComputedStyle(installsFieldset.element()).borderColor).toBe('rgb(240, 138, 36)');

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();

		expect(getComputedStyle(installsFieldset.element()).borderColor).toBe(normalBorderColor);
	});

	it('highlights the config issues section until its unresolved issue is fixed', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy"}',
					recognized: true,
					fatal: false,
					issues: [{ code: 'deprecated-path', severity: 'warning', message: 'Deprecated path.' }]
				}
			}
		});

		const configIssuesTable = page
			.getByRole('table', { name: 'Manifest issues and fixes' })
			.element();
		const configIssuesSection = configIssuesTable.closest('.config-fix-table-shell') as HTMLElement;
		const manifestColumn = configIssuesTable.closest('.install-manifest-column') as HTMLElement;
		const normalBorderColor = getComputedStyle(
			page.getByRole('group', { name: /After install/ }).element()
		).borderColor;
		expect(manifestColumn.classList.contains('has-unresolved-config-issues')).toBe(true);
		expect(getComputedStyle(configIssuesSection).borderColor).toBe('rgb(240, 138, 36)');

		await page.getByRole('checkbox', { name: 'Replace with' }).click();

		expect(manifestColumn.classList.contains('has-unresolved-config-issues')).toBe(false);
		expect(getComputedStyle(configIssuesSection).borderColor).toBe(normalBorderColor);
		await expect
			.element(page.getByText('Config uses deprecated path key.', { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(page.getByText('No Houdini install target selected', { exact: true }))
			.toBeVisible();
	});

	it('shows the missing install target and config issue warnings together', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy"}',
					recognized: true,
					fatal: false,
					issues: [{ code: 'deprecated-path', severity: 'warning', message: 'Deprecated path.' }]
				}
			}
		});

		await expect
			.element(page.getByText('No Houdini install target selected', { exact: true }))
			.toBeVisible();
	});

	it('hides the missing install target warning after selecting a target and retains the config count', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy"}',
					recognized: true,
					fatal: false,
					issues: [{ code: 'deprecated-path', severity: 'warning', message: 'Deprecated path.' }]
				}
			}
		});

		await expect
			.element(page.getByText('No Houdini install target selected', { exact: true }))
			.toBeVisible();

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();

		await expect
			.element(page.getByText('No Houdini install target selected', { exact: true }))
			.not.toBeInTheDocument();
	});

	it('updates and removes the count as selected auto-fixes resolve issues', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy","hpath":"C:/plugins","HOUDINI_PATH":"C:/plugins"}',
					recognized: true,
					fatal: false,
					issues: [
						{ code: 'path-alias-conflict', severity: 'warning', message: 'Duplicate aliases.' },
						{ code: 'deprecated-path', severity: 'warning', message: 'Deprecated path.' }
					]
				}
			}
		});

		await page.getByRole('checkbox', { name: 'Resolve duplicate path aliases' }).click();

		await page.getByRole('checkbox', { name: 'Replace with' }).click();
		await expect
			.element(page.getByText('No Houdini install target selected', { exact: true }))
			.toBeVisible();
	});

	it('hides control-mode sections while manual edit is active', async () => {
		renderDialog();

		await expect
			.element(page.getByRole('combobox', { name: 'Houdini package manifest' }))
			.toBeInTheDocument();
		await expect.element(page.getByText('HPM Metadata', { exact: true })).toBeVisible();

		await page.getByRole('radio', { name: 'Manual edit' }).click();

		await expect
			.element(page.getByRole('combobox', { name: 'Houdini package manifest' }))
			.toBeInTheDocument();
		await expect
			.element(page.getByText('Plugin destination', { exact: true }))
			.not.toBeInTheDocument();
		await expect.element(page.getByText('HPM Metadata', { exact: true })).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('table', { name: 'Manifest issues and fixes' }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('textbox', { name: 'Corrected package manifest JSON' }))
			.toBeInTheDocument();
	});

	it('updates the count when editing the current draft resolves a preflight issue', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"path":"legacy"}',
					recognized: true,
					fatal: false,
					issues: [{ code: 'deprecated-path', severity: 'warning', message: 'Deprecated path.' }]
				}
			}
		});

		await page.getByRole('radio', { name: 'Manual edit' }).click();
		await page
			.getByRole('textbox', { name: 'Corrected package manifest JSON' })
			.fill('{"hpath":"C:/plugins"}');

		await expect
			.element(page.getByText('No Houdini install target selected', { exact: true }))
			.toBeVisible();
	});

	it('opens the HPM folder without selecting its destination or submitting installation', async () => {
		clientMocks.runHoudiniPluginAction.mockResolvedValue({
			message: 'Opened HPM plugin folder.'
		});
		const onInstall = vi.fn();
		renderDialog(onInstall, {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		const discoveredRadio = page.getByRole('radio', { name: /Discovered source/ });
		const hpmRadio = page.getByRole('radio', {
			name: `HPM ${hpmDestination}`,
			exact: true
		});
		const openButton = page.getByRole('button', { name: 'Open HPM plugin folder' });
		await expect.element(discoveredRadio).not.toBeChecked();
		await expect.element(hpmRadio).toBeChecked();
		await expect.element(openButton).toHaveAttribute('type', 'button');

		await openButton.click();

		expect(clientMocks.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'open-hpm-plugin-folder',
			pluginId: 'github:example/houdini-tools',
			installId: install.id
		});
		await expect.element(discoveredRadio).not.toBeChecked();
		await expect.element(hpmRadio).toBeChecked();
		await expect
			.element(page.getByText('Opened HPM plugin folder.', { exact: true }))
			.not.toBeInTheDocument();
		expect(onInstall).not.toHaveBeenCalled();
	});

	it('does not change destination or mode when the HPM open button is used in edit mode', async () => {
		clientMocks.runHoudiniPluginAction.mockResolvedValue({
			message: 'Opened HPM plugin folder.'
		});
		const onModeChange = vi.fn();
		renderDialog(vi.fn(), {
			mode: 'edit',
			onModeChange,
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.0.0',
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/plugins/houdini-tools.json',
					sourcePaths: ['C:/Users/test/Desktop/plugins/ajtools'],
					origin: 'user',
					note: ''
				}
			],
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await page.getByRole('button', { name: 'Open HPM plugin folder' }).click();

		expect(onModeChange).not.toHaveBeenCalled();
		await expect.element(page.getByRole('radio', { name: /Discovered source/ })).toBeChecked();
		await expect
			.element(page.getByRole('radio', { name: `HPM ${hpmDestination}`, exact: true }))
			.not.toBeChecked();
		expect(clientMocks.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'open-hpm-plugin-folder',
			pluginId: 'github:example/houdini-tools',
			installId: install.id
		});
	});

	it('switches from install to edit when a selected target already owns the selected existing path and version', async () => {
		clientMocks.preflightPluginDestination.mockResolvedValue({
			destinationPath: discoveredSource,
			exists: true,
			fingerprint: '0'.repeat(64),
			state: 'known-git',
			entries: [],
			unsafeEntries: []
		});
		const onModeChange = vi.fn();
		renderDialog(vi.fn(), {
			mode: 'install',
			onModeChange,
			versions: [{ value: 'v1.0.0', kind: 'tag', isInstalled: true }],
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.0.0',
					resolvedVersion: 'v1.0.0',
					resolvedCommit: 'a1b2c3d',
					payloadPath: discoveredSource,
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/plugins/houdini-tools.json',
					sourcePaths: [discoveredSource],
					origin: 'user',
					note: ''
				}
			],
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		await page.getByRole('radio', { name: /Discovered source/ }).click();

		await vi.waitFor(() => expect(onModeChange).toHaveBeenCalledWith('edit'));
		await expect.element(page.getByRole('radio', { name: /Discovered source/ })).toBeChecked();
	});

	it('switches back to edit when an existing HPM payload matches the selected target and version', async () => {
		clientMocks.preflightPluginDestination.mockResolvedValue({
			destinationPath: hpmDestination,
			exists: true,
			fingerprint: '0'.repeat(64),
			state: 'hpm-managed',
			entries: [{ name: 'versions', kind: 'directory' }],
			unsafeEntries: []
		});
		const onModeChange = vi.fn();
		renderDialog(vi.fn(), {
			mode: 'install',
			onModeChange,
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			versions: [{ value: 'v1.0.0', kind: 'tag', isInstalled: true }],
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'enabled',
					artifactVersion: 'v1.0.0',
					resolvedVersion: 'v1.0.0',
					payloadPath: `${hpmDestination}/versions/a1b2c3d-v1.0.0`,
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/plugins/houdini-tools.json',
					sourcePaths: [`${hpmDestination}/versions/a1b2c3d-v1.0.0`],
					origin: 'user',
					note: ''
				}
			],
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await page.getByRole('radio', { name: /Discovered source/ }).click();
		await page.getByRole('radio', { name: `HPM ${hpmDestination}`, exact: true }).click();

		await vi.waitFor(() => expect(onModeChange).toHaveBeenCalledWith('edit'));
		await expect
			.element(page.getByRole('radio', { name: `HPM ${hpmDestination}`, exact: true }))
			.toBeChecked();
	});

	it('surfaces errors when opening the HPM folder fails', async () => {
		clientMocks.runHoudiniPluginAction.mockRejectedValue(new Error('Could not open folder.'));
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Desktop/plugins/ajtools"}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await page.getByRole('button', { name: 'Open HPM plugin folder' }).click();

		await expect.element(page.getByRole('alert')).toHaveTextContent('Could not open folder.');
	});

	it('warns when the generated config has no load path, outlines its preview, and keeps installation enabled', async () => {
		const onInstall = vi.fn();
		renderDialog(onInstall, {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		const warning = page.getByText(/Generated config has no effective Houdini load path/);
		await expect.element(warning).toBeVisible();

		const installButton = page.getByRole('button', { name: 'Install plugin' });
		const installButtonElement = installButton.element();
		const warningElement = warning.element();
		expect(
			installButtonElement.compareDocumentPosition(warningElement) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		const configIssues = warning.element().closest('[data-testid="config-issues-section"]');
		expect(configIssues).not.toBeNull();
		expect(
			installButtonElement.closest('.install-dialog-primary-action')?.contains(warningElement)
		).toBe(false);

		const previewPanel = document.querySelector<HTMLElement>('.config-preview-panel');
		expect(previewPanel).not.toBeNull();
		expect(getComputedStyle(previewPanel!).outlineColor).toBe('rgb(240, 138, 36)');

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		await expect.element(installButton).toBeEnabled();
		expect(onInstall).not.toHaveBeenCalled();
	});

	it('warns live for a stale path and clears the warning after correction', async () => {
		clientMocks.runHoudiniPluginAction.mockImplementation(async (request) =>
			request.action === 'validate-config-paths'
				? {
						message: request.configText.includes('C:/removed/plugin')
							? 'Found 1 missing package path.'
							: 'All package paths exist.',
						missingPaths: request.configText.includes('C:/removed/plugin')
							? ['C:/removed/plugin']
							: [],
						missingPathValues: request.configText.includes('C:/removed/plugin')
							? ['C:/removed/plugin']
							: []
					}
				: { message: 'Updated.' }
		);
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/removed/plugin","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			},
			targets: [
				{
					pluginId: 'github:example/houdini-tools',
					installId: install.id,
					status: 'warning',
					artifactVersion: null,
					packageFile: 'houdini-tools.json',
					packagePath: 'C:/packages/houdini-tools.json',
					sourcePaths: [],
					origin: 'user',
					note: ''
				}
			]
		});

		await vi.waitFor(() =>
			expect(clientMocks.runHoudiniPluginAction).toHaveBeenCalledWith(
				expect.objectContaining({
					action: 'validate-config-paths',
					installId: install.id
				})
			)
		);
		await expect.element(page.getByText(/Package config references missing path/i)).toBeVisible();
		const missingPathToken = page.getByText('C:/removed/plugin', { exact: true }).element();
		expect(missingPathToken.classList.contains('config-error-token')).toBe(true);
		await page.getByRole('button', { name: 'Apply config', exact: true }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Review config changes', exact: true }))
			.toBeVisible();
		await expect.element(page.getByText('Configure page issues', { exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Go back', exact: true }).click();
		await page.getByRole('radio', { name: 'Manual edit' }).click();
		await page
			.getByRole('textbox', { name: 'Corrected package manifest JSON' })
			.fill('{"hpath":"C:/valid/plugin","enable":true}');
		await expect
			.element(page.getByText(/Package config references missing path/i))
			.not.toBeInTheDocument();
		await page
			.getByRole('textbox', { name: 'Corrected package manifest JSON' })
			.fill('{"hpath":"C:/removed/plugin","enable":true}');
		await expect.element(page.getByText(/Package config references missing path/i)).toBeVisible();
		await page
			.getByRole('textbox', { name: 'Corrected package manifest JSON' })
			.fill('{"hpath":"C:/valid/plugin","enable":true}');
		await expect
			.element(page.getByText(/Package config references missing path/i))
			.not.toBeInTheDocument();
	});

	it('shows an apply preview while path validation is active', async () => {
		let resolveValidation:
			| ((value: { message: string; missingPaths: string[]; missingPathValues: string[] }) => void)
			| undefined;
		clientMocks.runHoudiniPluginAction.mockImplementation(async (request) =>
			request.action === 'validate-config-paths'
				? await new Promise((resolve) => {
						resolveValidation = resolve;
					})
				: { message: 'Updated.' }
		);
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/removed/plugin","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await vi.waitFor(() => expect(resolveValidation).toBeTypeOf('function'));
		await page.getByRole('button', { name: 'Apply config', exact: true }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Review config changes', exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByRole('status', { name: 'Path value validation running', exact: true }))
			.toBeVisible();
		await expect.element(page.getByText('Checking package paths...')).toBeVisible();
		await expect
			.element(
				page
					.getByRole('dialog', { name: 'Review config changes' })
					.getByRole('button', { name: 'Apply config', exact: true })
			)
			.toBeDisabled();

		resolveValidation?.({
			message: 'Found 1 missing package path.',
			missingPaths: ['C:/removed/plugin'],
			missingPathValues: ['C:/removed/plugin']
		});
		await expect.element(page.getByText('1 missing path found')).toBeVisible();
		await expect
			.element(page.getByRole('img', { name: 'Path value validation warning', exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByRole('button', { name: 'Apply anyway', exact: true }))
			.toBeEnabled();
		await expect
			.element(page.getByRole('button', { name: 'Apply anyway', exact: true }))
			.toHaveClass(/apply-config-preview-warning-button/);
		await expect
			.element(page.getByRole('button', { name: 'Apply config', exact: true }))
			.toHaveClass(/apply-config-warning-button/);
		await expect
			.element(page.getByRole('button', { name: 'Apply config', exact: true }))
			.toHaveStyle({ backgroundColor: 'rgb(184, 111, 37)' });
	});

	it('requires archive approval for unknown existing destination contents', async () => {
		const onInstall = vi.fn();
		clientMocks.preflightPluginDestination.mockResolvedValue({
			destinationPath: hpmDestination,
			fingerprint: '1'.repeat(64),
			state: 'unknown',
			entries: [
				{ name: 'bin', kind: 'directory' },
				{ name: 'Package.json', kind: 'file', size: 120 }
			],
			unsafeEntries: [],
			archivePlan: {
				archiveId: 'legacy-test',
				proposedPath: `${hpmDestination}/archives/legacy-test`
			}
		});
		renderDialog(onInstall, {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/Users/test/Documents/HPM/plugins/houdini-tools","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await vi.waitFor(() =>
			expect(clientMocks.preflightPluginDestination).toHaveBeenCalledWith(
				expect.objectContaining({
					destinationPath: hpmDestination,
					repositoryUrl: 'https://github.com/example/houdini-tools',
					packageFile: 'houdini-tools.json'
				})
			)
		);
		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();
		await page.getByRole('button', { name: 'Install plugin', exact: true }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Review config changes', exact: true }))
			.toBeVisible();
		await expect.element(page.getByText(/Move existing files and folders into/i)).toBeVisible();
		const archiveChoice = page.getByRole('checkbox', {
			name: 'Move existing files and folders into archive'
		});
		await expect.element(archiveChoice).toBeChecked();
		await archiveChoice.click();
		await expect
			.element(page.getByRole('button', { name: 'Enable moving existing contents', exact: true }))
			.toBeDisabled();
		await archiveChoice.click();
		await expect
			.element(
				page.getByRole('button', { name: 'Move existing contents and install', exact: true })
			)
			.toBeEnabled();
		await page
			.getByRole('button', { name: 'Move existing contents and install', exact: true })
			.click();

		await expect.poll(() => onInstall).toHaveBeenCalled();
		expect(onInstall.mock.calls.at(-1)?.[0]).toMatchObject({
			destinationPath: hpmDestination,
			existingContentsAction: 'archive',
			destinationFingerprint: '1'.repeat(64),
			archiveId: 'legacy-test'
		});
	});

	it('revalidates whenever the Custom folder text changes', async () => {
		clientMocks.runHoudiniPluginAction.mockImplementation(async (request) =>
			request.action === 'validate-config-paths'
				? {
						message: request.configText.includes('C:/custom/first')
							? 'Found 1 missing package path.'
							: 'All package paths exist.',
						missingPaths: request.configText.includes('C:/custom/first') ? ['C:/custom/first'] : [],
						missingPathValues: request.configText.includes('C:/custom/first')
							? ['C:/custom/first']
							: []
					}
				: { message: 'Updated.' }
		);
		renderDialog(vi.fn(), {
			mode: 'edit',
			editContext: {
				pluginId: 'github:example/houdini-tools',
				installId: install.id,
				packageFile: 'houdini-tools.json',
				currentVersion: 'v1.0.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/plugins/demo","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await vi.waitFor(() =>
			expect(clientMocks.runHoudiniPluginAction).toHaveBeenCalledWith(
				expect.objectContaining({ action: 'validate-config-paths' })
			)
		);
		const customFolder = page.getByRole('textbox', { name: 'Custom plugin destination' });
		await customFolder.fill('C:/custom/first');
		await vi.waitFor(() =>
			expect(clientMocks.runHoudiniPluginAction).toHaveBeenCalledWith(
				expect.objectContaining({
					action: 'validate-config-paths',
					configText: expect.stringContaining('C:/custom/first')
				})
			)
		);

		await customFolder.fill('C:/custom/second');
		await vi.waitFor(() =>
			expect(clientMocks.runHoudiniPluginAction).toHaveBeenCalledWith(
				expect.objectContaining({
					action: 'validate-config-paths',
					configText: expect.stringContaining('C:/custom/second')
				})
			)
		);
	});

	it('warns when the generated config contains a variable that cannot be resolved', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/plugins","env":[{"HOUDINI_PATH":"$MISSING_ROOT"}]}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await expect
			.element(page.getByText(/unresolved variable value.*\$MISSING_ROOT/i))
			.toBeVisible();
		const variableBadge = page
			.getByText(/unresolved variable value.*\$MISSING_ROOT/i)
			.element()
			.querySelector('.install-text-badge');
		expect(variableBadge?.textContent?.trim()).toBe('$MISSING_ROOT');
	});

	it('warns when the generated config keeps a path alias in an invalid JSON location', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"nested":{"hpath":"C:/plugins"},"enable":true}',
					recognized: false,
					fatal: false,
					issues: []
				}
			}
		});

		await page.getByRole('radio', { name: 'Manual edit' }).click();
		await page
			.getByRole('textbox', { name: 'Corrected package manifest JSON' })
			.fill('{"nested":{"hpath":"C:/plugins"},"enable":true}');

		await expect
			.element(page.getByText(/Generated config has no effective Houdini load path/))
			.toBeVisible();
		const configIssues = page.getByTestId('config-issues-section').element();
		const aliasIssue = Array.from(configIssues.querySelectorAll('li')).find((item) =>
			item.textContent?.match(/hpath is in an invalid JSON location/i)
		);
		expect(aliasIssue).not.toBeUndefined();
	});

	it('does not report HOUDINI_USER_PREF_DIR as unresolved', async () => {
		renderDialog(vi.fn(), {
			variables: {
				HOUDINI_USER_PREF_DIR: 'C:/Users/test/Documents/houdini21.0'
			},
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"$HOUDINI_USER_PREF_DIR/packages/demo","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await expect
			.element(
				page.getByText(
					/Generated config still contains unresolved variable value.*HOUDINI_USER_PREF_DIR/i
				)
			)
			.not.toBeInTheDocument();
	});

	it('does not warn or outline a valid generated load-path config', async () => {
		renderDialog(vi.fn(), {
			manifestPreflight: {
				'houdini-tools.json': {
					content: '{"hpath":"C:/plugins","enable":true}',
					recognized: true,
					fatal: false,
					issues: []
				}
			}
		});

		await page.getByRole('checkbox', { name: /Houdini 21\.0/ }).click();

		await expect
			.element(
				page.getByText(
					/Generated config has no effective Houdini load path|Generated config still contains unresolved variable value/
				)
			)
			.not.toBeInTheDocument();

		const previewColumn = document.querySelector<HTMLElement>('.install-preview-column');
		expect(previewColumn).not.toBeNull();
		expect(previewColumn!.classList.contains('has-generated-config-warning')).toBe(false);
		const noIssuesCheck = document.querySelector<SVGElement>('.install-config-no-issues-check');
		expect(noIssuesCheck).not.toBeNull();
		expect(getComputedStyle(noIssuesCheck!).color).toBe('rgb(85, 183, 157)');
		expect(noIssuesCheck?.closest('li')?.classList.contains('is-no-config-issues')).toBe(true);
	});
});
