import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ConfigureWorkspace from './ConfigureWorkspace.svelte';
import { pluginDiscoveryState } from '../plugin-discovery/discovery-state.svelte';
import type { PluginDiscoveryCandidate } from '../plugin-discovery/types';
const api = vi.hoisted(() => vi.fn());
vi.mock('../houdini/workspace', () => ({ workspace: api }));
vi.mock('../houdini/client', () => ({
	runHoudiniPluginAction: async () => ({ configText: '{"enable":false,"hpath":"$MOPS"}' })
}));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/configure') } }));
const installs = ['440', '559'].map((build) => ({
	id: build,
	version: '21.0',
	build,
	variables: {}
}));
const repo = 'https://github.com/example/MOPS';
const existing = {
	packagePath: 'C:/packages/MOPS.json',
	packageFile: 'MOPS.json',
	origin: 'user',
	pluginId: 'm',
	installId: '440'
};
const data = {
	installs,
	plugins: [
		{
			id: 'm',
			name: 'MOPS',
			repositoryUrl: repo,
			sources: [{ exists: true, path: 'C:/plugins/example/MOPS/versions/v1' }]
		}
	],
	targets: [existing, { ...existing, installId: '559' }]
};
beforeEach(() => {
	localStorage.removeItem('hpm.package-drafts.v2');
	api.mockReset().mockImplementation(async (req) => {
		if (req.action === 'info')
			return {
				discovery: data,
				info: { settings: { root: 'C:/plugins', automaticCleanup: false }, versions: [] }
			};
		if (req.action === 'inventory') return { versions: [] };
		if (req.action === 'choose-folder') return { folder: 'D:/Plugins' };
		if (req.action === 'refs')
			return {
				choices: [
					{ ref: 'v2', kind: 'Tag', sha: '2'.repeat(40) },
					{ ref: 'main', kind: 'Branch', sha: '3'.repeat(40) },
					{ ref: '4'.repeat(40), kind: 'Commit', sha: '4'.repeat(40), summary: 'Fix shelves' }
				]
			};
		if (req.action === 'apply') return { message: 'Changes applied' };
		if (req.action === 'revision')
			return {
				revision: {
					repository: repo,
					ref: req.ref,
					root: req.root ?? 'C:/plugins',
					commit: req.commit ?? '2'.repeat(40),
					files: ['MOPS.json'],
					manifest: 'MOPS.json',
					text: '{"hpath":"$MOPS"}',
					directory: 'C:/versions/v2'
				}
			};
		if (req.action === 'review')
			return {
				review: {
					warnings: [],
					evaluated: ['21.0.559 will load v2'],
					checkouts: [],
					files: [{ path: 'C:/packages/MOPS-v2.json', before: null, after: '{"hpath":"$MOPS"}' }],
					removals: [],
					digest: 'abc'
				}
			};
		throw Error('Unexpected write');
	});
});
afterEach(() => {
	cleanup();
	pluginDiscoveryState.installCandidate = null;
	pluginDiscoveryState.installQueue = [];
	localStorage.removeItem('hpm.package-drafts.v2');
});
it('requires a starter and sends only the requested build for review without writing', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'From GitHub', exact: true }).click();
	await page.getByLabelText('Public repository').fill(repo);
	await page.getByRole('button', { name: /Choose version/ }).click();
	await page.getByText('v2', { exact: true }).click();
	await page.getByRole('button', { name: /Browse/ }).click();
	await expect.element(page.getByLabelText('Custom plugin folder')).toHaveValue('D:/Plugins');
	await page.getByRole('button', { name: 'Configure revision' }).click();
	await expect.element(page.getByText('Choose your starting config')).toBeVisible();
	expect(api).toHaveBeenCalledWith(
		expect.objectContaining({
			action: 'revision',
			commit: '2'.repeat(40),
			ref: 'v2',
			root: 'D:/Plugins'
		})
	);
	await page.getByRole('button', { name: 'Version manifest' }).click();
	await page.getByRole('button', { name: '21.0', exact: true }).click();
	await page.getByRole('button', { name: '21.0.559', exact: true }).click();
	await expect
		.element(page.getByRole('button', { name: '21.0', exact: true }))
		.toHaveAttribute('aria-pressed', 'false');
	await page.getByRole('button', { name: 'Review changes' }).click();
	await expect.element(page.getByText('21.0.559 will load v2')).toBeVisible();
	expect(api.mock.calls.at(-1)?.[0]).toMatchObject({
		action: 'review',
		drafts: [{ scopes: ['21.0.559'], starter: 'upstream', text: '{"hpath":"$MOPS"}' }]
	});
	await expect.element(page.getByText('C:/packages/MOPS-v2.json', { exact: true })).toBeVisible();
	await expect.element(page.getByRole('button', { name: 'Apply changes' })).toBeVisible();
	await page.getByLabelText('Package filename').fill('Rename.json');
	await expect.element(page.getByRole('button', { name: 'Apply changes' })).not.toBeInTheDocument();
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
});
it('keeps independent blank drafts and restores hand-written variable references', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	await page.getByLabelText('Package filename').fill('Local.json');
	await page.getByLabelText('Corrected package manifest JSON').fill('{"hpath":"$TOOLS"}');
	await page.getByRole('button', { name: 'Duplicate' }).click();
	await expect.element(page.getByLabelText('Package filename')).toHaveValue('Local-copy.json');
	await page.getByLabelText('Corrected package manifest JSON').fill('{"enable":false}');
	await page.getByRole('button', { name: /Local\.json/ }).click();
	await expect
		.element(page.getByLabelText('Corrected package manifest JSON'))
		.toHaveValue('{"hpath":"$TOOLS"}');
});

it('selects a specific build to reactivate a stored config with no download', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: /Open config \(1\)/ }).click();
	const search = page.getByRole('searchbox');
	await expect.element(search).toHaveFocus();
	await search.fill('unknown');
	await expect.element(page.getByText(/Try another search/)).toBeVisible();
	await search.fill('mops 21.0.440');
	await page.getByRole('button', { name: /MOPS\.json/ }).click();
	await page.getByRole('combobox', { name: 'Activation' }).selectOptions('enable');
	await page.getByRole('button', { name: '21.0.559', exact: true }).click();
	await page.getByRole('button', { name: 'Review changes' }).click();
	await expect.element(page.getByText('21.0.559 will load v2')).toBeVisible();
	expect(api.mock.calls.at(-1)?.[0]).toMatchObject({
		action: 'review',
		drafts: [
			{
				activation: 'enable',
				source: existing.packagePath,
				scopes: ['21.0.559'],
				text: '{"enable":false,"hpath":"$MOPS"}'
			}
		]
	});
	await page.getByRole('button', { name: 'Apply changes' }).click();
	await expect.element(page.getByText('Changes applied')).toBeVisible();
	expect(api.mock.calls.filter(([r]) => r.action === 'apply')).toEqual([
		[
			{
				action: 'apply',
				digest: 'abc',
				drafts: [expect.objectContaining({ source: existing.packagePath, scopes: ['21.0.559'] })]
			}
		]
	]);
});

it('previews platform-specific paths without changing JSON and limits only the selected dependency', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const edit = page.getByLabelText('Corrected package manifest JSON');
	const config = {
		enable: true,
		requires: 'Core',
		hpath: [{ "houdini_os == 'linux'": '/tools/linux' }]
	};
	await edit.fill(JSON.stringify(config));
	await page
		.getByRole('group', { name: /Preview OS/ })
		.getByRole('radio', { name: 'Linux' })
		.click();
	const summary = document.querySelector<HTMLElement>('.report summary')!;
	expect(summary.textContent).toMatch(/linux.*Enabled.*1 resolved/s);
	summary.click();
	await expect.element(page.getByText('/tools/linux', { exact: true })).toBeVisible();
	await expect.element(edit).toHaveValue(JSON.stringify(config));
	await expect
		.element(page.getByText('Required package Core was not found in the scan.'))
		.toBeVisible();

	await page.getByLabelText('From', { exact: true }).fill('20.5');
	await page.getByLabelText('Through', { exact: true }).fill('21.0.559');
	await page.getByRole('button', { name: 'Set requires condition' }).click();
	await expect
		.poll(() => JSON.parse((edit.element() as HTMLTextAreaElement).value))
		.toEqual({
			...config,
			requires: { "houdini_version >= '20.5' and houdini_version <= '21.0.559'": 'Core' }
		});
	await page.getByLabelText('Houdini version', { exact: true }).fill('22.0.508');
	await expect
		.element(page.getByText('Required package Core was not found in the scan.'))
		.not.toBeInTheDocument();
});
it('reports deprecated paths live and preserves variables when fixing one', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const edit = page.getByLabelText('Corrected package manifest JSON');
	await edit.fill('{"path":"$ROOT","env":[{"ROOT":"C:/tools"}]}');
	await expect.element(page.getByText('Config uses deprecated path key.')).toBeVisible();
	await page.getByRole('button', { name: 'Replace path with hpath' }).click();
	expect(JSON.parse((edit.element() as HTMLTextAreaElement).value)).toEqual({
		hpath: '$ROOT',
		env: [{ ROOT: 'C:/tools' }]
	});
	await expect.element(page.getByText('Config issues · 0')).toBeVisible();
});

it('opens the recommended pinned draft from Discover, links its repository and switches to a searched commit', async () => {
	const candidate = {
		id: 'm',
		mode: 'install',
		repositoryUrl: repo,
		pinnedTag: 'v2',
		pinnedCommit: '2'.repeat(40),
		versions: [{ kind: 'tag', value: 'v2', isLatest: true }],
		defaultBranch: 'main'
	} as PluginDiscoveryCandidate;
	pluginDiscoveryState.installQueue = [candidate];
	pluginDiscoveryState.installCandidate = candidate;
	render(ConfigureWorkspace);
	await expect.element(page.getByRole('button', { name: 'Change version · v2' })).toBeVisible();
	expect(api).toHaveBeenCalledWith(
		expect.objectContaining({ action: 'revision', ref: 'v2', commit: '2'.repeat(40) })
	);
	expect(pluginDiscoveryState.installQueue).toEqual([]);
	await expect.element(page.getByLabelText('Public repository')).not.toBeInTheDocument();
	await expect
		.element(page.getByRole('link', { name: /Open GitHub/ }))
		.toHaveAttribute('href', repo);
	await page.getByRole('button', { name: /Change version/ }).click();
	await page.getByRole('button', { name: 'Commit', exact: true }).click();
	await page.getByRole('searchbox').fill('shelves');
	await page.getByText('Fix shelves').click();
	await expect.element(page.getByRole('button', { name: /Change version · 444444/ })).toBeVisible();
	expect(api).toHaveBeenCalledWith(
		expect.objectContaining({ action: 'revision', ref: '4'.repeat(40), commit: '4'.repeat(40) })
	);
	await expect.element(page.getByText('Choose your starting config')).toBeVisible();
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
});
it('conditions only the selected path operation, keeping order, variables and package activation', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const edit = page.getByLabelText('Corrected package manifest JSON');
	const operation = { method: 'replace', process_order: 2 };
	await edit.fill(
		JSON.stringify({
			enable: true,
			env: [{ HOUDINI_PATH: ['$BASE', { ...operation, value: '$BASE/tools' }] }]
		})
	);
	await page.getByText('Version and platform rules', { exact: true }).click();
	await page
		.getByRole('combobox', { name: /Rule applies to/ })
		.selectOptions('["env",0,"HOUDINI_PATH",1]');
	await page
		.getByRole('group', { name: /Operating system/ })
		.getByRole('radio', { name: 'Linux' })
		.click();
	await page.getByRole('button', { name: 'Set entry condition' }).click();
	await expect
		.poll(() => JSON.parse((edit.element() as HTMLTextAreaElement).value))
		.toEqual({
			enable: true,
			env: [
				{
					HOUDINI_PATH: [
						'$BASE',
						{ method: 'replace', process_order: 2, "houdini_os == 'linux'": '$BASE/tools' }
					]
				}
			]
		});
});

it('checks a simple quick setup for a whole series and waits for explicit approval', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'From GitHub', exact: true }).click();
	await page.getByLabelText('Public repository').fill('https://github.com/example/Tool');
	api.mockResolvedValueOnce({
		revision: {
			repository: 'https://github.com/example/Tool',
			ref: 'HEAD',
			commit: '5'.repeat(40),
			root: 'C:/plugins',
			files: ['Tool.json'],
			manifest: 'Tool.json',
			text: '{"hpath":"$TOOL"}',
			directory: 'C:/versions/Tool'
		}
	});
	await page.getByRole('button', { name: 'Quick setup for 21.0' }).click();
	await expect.element(page.getByRole('button', { name: 'Apply changes' })).toBeVisible();
	expect(api.mock.calls.at(-1)?.[0]).toMatchObject({
		action: 'review',
		drafts: [{ scopes: ['21.0'] }]
	});
	await expect
		.element(page.getByLabelText('Corrected package manifest JSON'))
		.toHaveValue('{"hpath":"$TOOL"}');
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
});

it('toggles and restores conditional load paths without altering HOUDINI_PATH in env', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const edit = page.getByLabelText('Corrected package manifest JSON');
	const path = page.getByRole('button', { name: 'Top-level load paths' });
	const env = [{ HOUDINI_PATH: '$BASE/common' }];
	const config = { hpath: [{ "houdini_os == 'linux'": '$BASE/linux', method: 'append' }], env };
	await edit.fill(JSON.stringify(config));
	await path.click();
	await expect.element(path).toHaveAttribute('aria-pressed', 'false');
	expect(JSON.parse((edit.element() as HTMLTextAreaElement).value)).toEqual({ env });
	await path.click();
	await expect.element(path).toHaveAttribute('aria-pressed', 'true');
	expect(JSON.parse((edit.element() as HTMLTextAreaElement).value)).toEqual(config);
	await edit.fill('{"hpath":"$BASE"}');
	await page.getByLabelText('hpath', { exact: true }).fill('$BASE/common');
	expect(JSON.parse((edit.element() as HTMLTextAreaElement).value)).toEqual({
		hpath: '$BASE/common'
	});
});

it('keeps original issues in the sidebar after repair and removes newly fixed issues', async () => {
	localStorage.setItem(
		'hpm.package-drafts.v2',
		JSON.stringify({
			active: 'd',
			drafts: [
				{
					id: 'd',
					name: 'Demo',
					file: 'Demo.json',
					scopes: [],
					text: '{"path":"C:/tools"}',
					original: '{"path":"C:/tools"}'
				}
			]
		})
	);
	render(ConfigureWorkspace);
	const issues = page.getByRole('region', { name: 'Config issues' });
	await issues.getByRole('button', { name: 'Replace path with hpath' }).click();
	await expect.element(issues.getByText('Config uses deprecated path key.')).toBeVisible();
	await expect.element(issues.getByLabelText('Fixed')).toBeVisible();
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"hpath":"C:/tools","requires":"NewPlugin"}');
	await expect.element(issues.getByText(/Required package NewPlugin/)).toBeVisible();
	await input.fill('{"hpath":"C:/tools"}');
	await expect.element(issues.getByText(/Required package NewPlugin/)).not.toBeInTheDocument();
	await expect.element(issues.getByLabelText('Fixed')).toBeVisible();
});

it('switches Enable from a boolean to a condition and back without changing individual paths', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const mode = page.getByRole('combobox', { name: 'Load package' });
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"enable":true,"hpath":"$TOOLS"}');
	await mode.selectOptions('condition');
	await page.getByRole('button', { name: 'Only 21.0.559' }).click();
	await page.getByRole('button', { name: 'Set enable condition' }).click();
	expect(JSON.parse((input.element() as HTMLTextAreaElement).value)).toEqual({
		enable: "houdini_version == '21.0.559'",
		hpath: '$TOOLS'
	});
	await mode.selectOptions('off');
	expect(JSON.parse((input.element() as HTMLTextAreaElement).value)).toEqual({
		enable: false,
		hpath: '$TOOLS'
	});
});
it('offers the range tool immediately for recommends and keeps a manually entered path editable', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"recommends":"","hpath":"$OLD"}');
	await expect
		.element(page.getByRole('button', { name: 'Set recommends condition' }))
		.toBeDisabled();
	await page.getByRole('button', { name: 'Choose package' }).click();
	await page.getByRole('dialog').getByText('MOPS', { exact: true }).click();
	await page.getByRole('button', { name: 'Only 21.0', exact: true }).click();
	await page.getByRole('button', { name: 'Set recommends condition' }).click();
	await page.getByRole('button', { name: 'Choose load path' }).click();
	await page.getByText('C:/plugins/example/MOPS/versions/v1', { exact: true }).click();
	await expect
		.element(page.getByLabelText('hpath', { exact: true }))
		.toHaveValue('C:/plugins/example/MOPS/versions/v1');
	await page.getByLabelText('hpath', { exact: true }).fill('$MOPS');
	expect(JSON.parse((input.element() as HTMLTextAreaElement).value)).toEqual({
		recommends: { "houdini_version == '21.0'": 'MOPS' },
		hpath: '$MOPS'
	});
});
