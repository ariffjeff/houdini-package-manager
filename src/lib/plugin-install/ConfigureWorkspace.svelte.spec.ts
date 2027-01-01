import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SettingsDialog from '../settings/SettingsDialog.svelte';
import { closeSettingsDialog } from '../settings/settings-dialog.svelte';
import ConfigureWorkspace from './ConfigureWorkspace.svelte';
import { pluginDiscoveryState } from '../plugin-discovery/discovery-state.svelte';
import type { PluginDiscoveryCandidate } from '../plugin-discovery/types';
const api = vi.hoisted(() => vi.fn());
vi.mock('../houdini/workspace', () => ({ workspace: api }));
vi.mock('../houdini/client', () => ({
	clearHoudiniDiscoveryCache: vi.fn(),
	runHoudiniPluginAction: async () => ({ configText: '{"enable":false,"hpath":"$MOPS"}' })
}));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/configure') } }));
const installs = ['440', '559'].map((build) => ({
	id: build,
	version: '21.0',
	build,
	variables: { MOPS: 'C:/plugins/example/MOPS' }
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
		if (req.action === 'settings')
			return {
				info: {
					settings: { root: req.root, automaticCleanup: req.automaticCleanup, locations: [] }
				}
			};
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
	closeSettingsDialog();
	pluginDiscoveryState.installCandidate = null;
	pluginDiscoveryState.installQueue = [];
	localStorage.removeItem('hpm.package-drafts.v2');
});
it('warns before changing another config and invalidates confirmation on further edits', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'From GitHub', exact: true }).click();
	await page.getByLabelText('Public repository').fill(repo);
	await page.getByRole('button', { name: /Choose version/ }).click();
	await page.getByText('v2', { exact: true }).click();
	await page.getByRole('button', { name: /Browse/ }).click();
	await expect.element(page.getByLabelText('Custom plugin folder')).toHaveValue('D:/Plugins');
	await page.getByRole('button', { name: 'Configure revision' }).click();
	await expect.element(page.getByRole('button', { name: 'Use existing config' })).toBeVisible();
	expect(api).toHaveBeenCalledWith(
		expect.objectContaining({
			action: 'revision',
			commit: '2'.repeat(40),
			ref: 'v2',
			root: 'D:/Plugins'
		})
	);
	await expect
		.element(page.getByRole('button', { name: '21.0', exact: true }))
		.toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('button', { name: '21.0.559', exact: true }).click();
	await expect
		.element(page.getByRole('button', { name: '21.0', exact: true }))
		.toHaveAttribute('aria-pressed', 'false');
	api.mockResolvedValueOnce({
		review: {
			digest: 'xyz',
			warnings: [],
			removals: [],
			files: [{ path: 'C:/packages/MOPS.json', before: '{}', after: '{"enable":false}' }]
		}
	});
	await page.getByRole('button', { name: 'Apply changes' }).click();
	await expect.element(page.getByText('Also update C:/packages/MOPS.json')).toBeVisible();
	expect(api.mock.calls.at(-1)?.[0]).toMatchObject({
		action: 'review',
		drafts: [{ scopes: ['21.0.559'], starter: 'upstream', text: '{"hpath":"$MOPS"}' }]
	});

	await expect.element(page.getByRole('button', { name: 'Confirm changes' })).toBeVisible();
	await page.getByLabelText('Package filename').fill('Rename.json');
	await expect
		.element(page.getByRole('button', { name: 'Confirm changes' }))
		.not.toBeInTheDocument();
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
	const editor = page.getByLabelText('Corrected package manifest JSON');
	await expect.element(editor).toBeDisabled();
	expect(JSON.parse((editor.element() as HTMLTextAreaElement).value).enable).toBe(
		"houdini_version == '21.0.559'"
	);
	await page.getByRole('button', { name: 'Edit base JSON' }).click();
	await expect.element(editor).toBeEnabled();
	expect(JSON.parse((editor.element() as HTMLTextAreaElement).value).enable).toBe(false);
	await page.getByRole('button', { name: 'Apply changes' }).click();
	await expect.element(page.getByText('Changes applied')).toBeVisible();
	expect(api.mock.calls.find(([req]) => req.action === 'review')?.[0]).toMatchObject({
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

it('keeps platform-specific JSON intact when limiting a dependency', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const edit = page.getByLabelText('Corrected package manifest JSON');
	const config = {
		enable: true,
		requires: 'Core',
		hpath: [{ "houdini_os == 'linux'": '/tools/linux' }]
	};
	await edit.fill(JSON.stringify(config));
	await expect.element(page.getByText('Test conditions')).not.toBeInTheDocument();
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
	await expect
		.element(page.getByText('Config uses deprecated path key.'))
		.toHaveStyle({ textDecorationLine: 'line-through' });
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
	await expect.element(page.getByRole('heading', { name: 'GitHub versions' })).toBeVisible();
	expect(api).toHaveBeenCalledWith(
		expect.objectContaining({ action: 'revision', ref: 'v2', commit: '2'.repeat(40) })
	);
	expect(pluginDiscoveryState.installQueue).toEqual([]);
	await expect.element(page.getByLabelText('Public repository')).not.toBeInTheDocument();
	await expect
		.element(page.getByRole('link', { name: /Open GitHub/ }))
		.toHaveAttribute('href', repo);
	await expect
		.element(page.getByRole('button', { name: /Tag v2/ }))
		.toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('button', { name: 'Commit', exact: true }).click();
	await page.getByRole('searchbox').fill('shelves');
	await page.getByText('Fix shelves').click();
	await expect
		.element(page.getByRole('button', { name: /Fix shelves/ }))
		.toHaveAttribute('aria-pressed', 'true');
	expect(api).toHaveBeenCalledWith(
		expect.objectContaining({ action: 'revision', ref: '4'.repeat(40), commit: '4'.repeat(40) }),
		expect.any(AbortSignal)
	);
	await expect.element(page.getByRole('button', { name: 'Use existing config' })).toBeVisible();
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
});
it('retains issue counts on inactive drafts and explains a version string in recommends', async () => {
	render(ConfigureWorkspace);
	const add = page.getByRole('button', { name: 'Blank config' });
	await add.click();
	await page.getByLabelText('Package filename').fill('qLib.json');
	await page.getByLabelText('Corrected package manifest JSON').fill(
		JSON.stringify({
			hpath: ' ',
			recommends: "houdini_version >= '17.5.321'",
			hpm: { managed: true }
		})
	);
	const card = page.getByRole('button', { name: /qLib\.json/ });
	await expect.element(page.getByText(/hpath is empty/)).toBeVisible();
	await expect.element(page.getByText(/as a recommended package name/)).toBeVisible();
	await expect.element(card).toHaveTextContent('3 issues');
	await add.click();
	await expect.element(card).toHaveTextContent('3 issues');
	await card.click();
	await expect.element(card).toHaveTextContent('3 issues');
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
	await expect
		.element(page.getByRole('button', { name: '21.0', exact: true }))
		.toHaveAttribute('aria-pressed', 'true');
	expect(api.mock.calls.some(([r]) => r.action === 'review')).toBe(false);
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
	const mode = page.getByRole('group', { name: 'Load package' });
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"enable":true,"hpath":"$TOOLS"}');
	await mode.getByRole('button', { name: 'Conditional' }).click();
	const summary = page.getByText('Enable condition', { exact: true });
	await summary.click();
	expect(summary.element().closest('details')?.open).toBe(false);
	await summary.click();
	await page.getByRole('button', { name: 'Only 21.0.559' }).click();
	await expect
		.element(page.getByRole('button', { name: 'Set enable condition' }))
		.not.toBeInTheDocument();
	expect(JSON.parse((input.element() as HTMLTextAreaElement).value)).toEqual({
		enable: "houdini_version == '21.0.559'",
		hpath: '$TOOLS'
	});
	await page
		.getByRole('group', { name: 'Operating system' })
		.getByRole('radio', { name: 'Linux' })
		.click();
	await expect
		.poll(() => JSON.parse((input.element() as HTMLTextAreaElement).value).enable)
		.toBe("houdini_version == '21.0.559' and houdini_os == 'linux'");
	await mode.getByRole('button', { name: 'Disabled' }).click();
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
	await expect.element(page.getByRole('radio', { name: 'Linux' })).toBeDisabled();
	await page.getByRole('button', { name: 'Choose package' }).click();
	await page.getByRole('dialog').getByText('MOPS', { exact: true }).click();
	await page.getByRole('button', { name: 'Only 21.0', exact: true }).click();
	await page.getByRole('radio', { name: 'Linux' }).click();
	expect(JSON.parse((input.element() as HTMLTextAreaElement).value).recommends).toEqual({
		"houdini_version == '21.0' and houdini_os == 'linux'": 'MOPS'
	});
	await page.getByRole('radio', { name: 'Any OS' }).click();
	await page.getByText('Recommendation condition').click();
	await expect.element(page.getByLabelText('From', { exact: true })).not.toBeVisible();
	await page.getByRole('button', { name: 'Jump to recommends' }).click();
	expect(document.activeElement?.textContent).toContain('Recommendation condition');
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

it('locks only submitted drafts and keeps the active editor and changes after an async write', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const file = page.getByLabelText('Package filename');
	await file.fill('First.json');
	await page.getByRole('button', { name: 'Duplicate' }).click();
	const first = page.getByRole('button', { name: /First\.json/ });
	const second = page.getByRole('button', { name: /First-copy\.json/ });
	const deferred = Promise.withResolvers<{ message: string }>();
	api
		.mockResolvedValueOnce({ review: { digest: 'd', files: [], removals: [], warnings: [] } })
		.mockReturnValueOnce(deferred.promise);
	await page.getByRole('button', { name: 'Apply changes' }).click();
	await expect.element(file).toBeDisabled();
	await expect.element(second).toHaveTextContent('Applying');
	await first.click();
	await file.fill('Keep.json');
	await second.click();
	await expect.element(file).toBeDisabled();
	await page.getByRole('button', { name: /Keep\.json/ }).click();
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"enable":false}');
	deferred.resolve({ message: 'Done saving' });
	await expect.element(page.getByText('Done saving')).toBeVisible();
	await expect.element(file).toHaveValue('Keep.json');
	await expect.element(input).toHaveValue('{"enable":false}');
	await expect.element(second).not.toBeInTheDocument();
	expect(api.mock.calls.find(([r]) => r.action === 'apply')?.[0]).toMatchObject({
		digest: 'd',
		drafts: [{ file: 'First-copy.json' }]
	});
});
it('confirms removals once and unlocks a failed write without losing drafts', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	await page.getByRole('button', { name: 'Duplicate' }).click();
	api
		.mockResolvedValueOnce({
			review: {
				digest: 'remove',
				files: [{ path: 'old.json', before: '{}', after: null }],
				warnings: [],
				removals: []
			}
		})
		.mockRejectedValueOnce(Error('Disk changed'));
	await page.getByRole('button', { name: 'Apply all (2)' }).click();
	await expect.element(page.getByText('Remove old.json')).toBeVisible();
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
	await page.getByRole('button', { name: 'Confirm all changes' }).click();
	await expect.element(page.getByText(/Disk changed/)).toBeVisible();
	await expect.element(page.getByRole('button', { name: 'Apply all (2)' })).toBeEnabled();
	await expect.element(page.getByLabelText('Package filename')).toBeEnabled();
	expect(api.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'apply', digest: 'remove' });
});

it('offers the saved global HPM folder and preserves conditional entry metadata when choosing a folder', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"hpath":"$OLD"}');
	await page.getByRole('button', { name: 'Choose load path' }).click();
	await page.getByText('Global HPM folder').click();
	await expect.element(page.getByLabelText('hpath', { exact: true })).toHaveValue('C:/plugins');
	await input.fill(
		JSON.stringify({
			hpath: [{ "houdini_os == 'linux'": '$OLD', method: 'append', process_order: 3 }]
		})
	);
	await expect.element(page.getByText('Path and environment rules')).not.toBeInTheDocument();
	await expect.element(input).toHaveValue(
		JSON.stringify({
			hpath: [{ "houdini_os == 'linux'": '$OLD', method: 'append', process_order: 3 }]
		})
	);
});

it('opens Configure settings in the global dialog and keeps local versions separate', async () => {
	render(ConfigureWorkspace);
	render(SettingsDialog);
	await page.getByRole('button', { name: 'Configure settings' }).click();
	const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
	const folder = dialog.getByLabelText('Default plugins folder');
	await expect.element(folder).toHaveValue('C:/plugins');
	await folder.fill('D:/new');
	await dialog.getByRole('button', { name: 'Library' }).click();
	await dialog.getByRole('button', { name: 'Configure' }).click();
	await expect.element(folder).toHaveValue('D:/new');
	await dialog.getByRole('button', { name: 'Save changes' }).click();
	await expect.element(dialog.getByRole('button', { name: 'Saved' })).toBeVisible();
	expect(api).toHaveBeenCalledWith({ action: 'settings', root: 'D:/new', automaticCleanup: false });
	await dialog.getByRole('button', { name: 'Close settings' }).click();
	await page.getByRole('button', { name: 'Local versions' }).click();
	await expect.element(page.getByText(/Git checkouts on disk/)).toBeVisible();
	await expect.element(page.getByLabelText('Default plugins folder')).not.toBeInTheDocument();
});

it('keeps fixes in the sidebar, reports health and marks a changed draft', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"enable":true,"hpm":{"old":1}}');
	const issues = page.getByRole('region', { name: 'Config issues' });
	await expect.element(issues.getByText(/legacy HPM metadata/)).toBeVisible();
	await issues.getByRole('button', { name: 'Remove HPM metadata' }).click();
	expect(JSON.parse((input.element() as HTMLTextAreaElement).value)).toEqual({ enable: true });
	await input.fill('{"enable":false,}');
	await expect
		.element(page.getByRole('status', { name: 'Config health' }))
		.toHaveTextContent('Invalid JSON');
	await expect
		.element(page.getByRole('button', { name: /Package\.json/ }))
		.toHaveTextContent('Unsaved');
	await issues.getByRole('button', { name: 'Repair JSON syntax' }).click();
	expect(JSON.parse((input.element() as HTMLTextAreaElement).value)).toEqual({ enable: false });
});

it('blocks invalid JSON even for an existing config and keeps edits on cancel', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: /Open config/ }).click();
	await page.getByRole('button', { name: /MOPS\.json/ }).click();
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"enable":true,}');
	await page.getByRole('button', { name: 'Apply changes' }).click();
	const dialog = page.getByRole('dialog', { name: '1 config issue' });
	await expect.element(dialog).toHaveTextContent('Fix the JSON');
	await expect.element(page.getByRole('button', { name: 'Apply anyway' })).not.toBeInTheDocument();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect.element(input).toHaveValue('{"enable":true,}');
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
});
it('counts issues in inactive drafts and waits for Apply anyway on the reviewed batch', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	await page.getByLabelText('Package filename').fill('Local.json');
	const input = page.getByLabelText('Corrected package manifest JSON');
	await input.fill('{"path":"C:/tools"}');
	await page.getByRole('button', { name: 'Duplicate' }).click();
	await input.fill('{"enable":true}');
	const submit = page.getByRole('button', { name: 'Apply all (2)' });
	await submit.click();
	const dialog = page.getByRole('dialog', { name: '1 config issue' });
	await expect.element(dialog).toHaveTextContent('Local.json');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
	await submit.click();
	await dialog.getByRole('button', { name: 'Apply anyway' }).click();
	await expect.element(page.getByText('Changes applied')).toBeVisible();
	expect(api.mock.calls.find(([r]) => r.action === 'apply')?.[0]).toMatchObject({
		digest: 'abc',
		drafts: [{ file: 'Local.json' }, { file: 'Local-copy.json' }]
	});
});

it('opens issues before review finishes and respects cancellation', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	await page.getByLabelText('Corrected package manifest JSON').fill('{"path":"D:/tools"}');
	const deferred = Promise.withResolvers<unknown>();
	api.mockReturnValueOnce(deferred.promise);
	await expect.element(page.getByLabelText('Config has issues')).toBeVisible();
	await page.getByRole('button', { name: /Apply changes/ }).click();
	const dialog = page.getByRole('dialog', { name: '1 config issue' });
	await expect.element(dialog).toHaveTextContent('Checking changes');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	deferred.resolve({ review: { digest: 'd', files: [], warnings: [], removals: [] } });
	await expect.element(page.getByRole('button', { name: /Apply changes/ })).toBeEnabled();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(api.mock.calls.some(([r]) => r.action === 'apply')).toBe(false);
});

it('selects the next neighbor on discard and the previous neighbor after applying the last draft', async () => {
	const drafts = ['A', 'B', 'C'].map((id) => ({
		id,
		file: id + '.json',
		name: id,
		scopes: ['21.0'],
		text: '{"enable":true}',
		original: '{"enable":true}'
	}));
	localStorage.setItem('hpm.package-drafts.v2', JSON.stringify({ active: 'B', drafts }));
	const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
	try {
		render(ConfigureWorkspace);
		await page.getByRole('button', { name: 'Discard' }).click();
		const field = page.getByLabelText('Package filename');
		await expect.element(field).toHaveValue('C.json');
		await page.getByRole('button', { name: 'Apply changes' }).click();
		await expect.element(field).toHaveValue('A.json');
		await expect.element(page.getByRole('button', { name: /C\.json/ })).not.toBeInTheDocument();
	} finally {
		confirm.mockRestore();
	}
});

it('moves paths between aliases without expanding variables or overwriting other environment entries', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const input = page.getByLabelText('Corrected package manifest JSON');
	const env = [{ TOOLS: 'D:/tools' }];
	await input.fill(JSON.stringify({ hpath: '$TOOLS', env }));
	const group = page.getByRole('group', { name: 'Path package key' });
	const envButton = group.getByRole('button', { name: 'HOUDINI_PATH' });
	await envButton.click();
	await expect.element(envButton).toHaveAttribute('aria-pressed', 'true');
	const read = () => JSON.parse((input.element() as HTMLTextAreaElement).value);
	const toggle = page.getByRole('button', { name: 'Top-level load paths' });
	await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
	await toggle.click();
	expect(read()).toEqual({ env });
	await toggle.click();
	expect(read()).toEqual({ env: [...env, { HOUDINI_PATH: '$TOOLS' }] });
	await group.getByRole('button', { name: 'hpath', exact: true }).click();
	expect(read()).toEqual({ hpath: '$TOOLS', env });
	await input.fill(JSON.stringify({ env: [{ HOUDINI_PATH: '', OTHER: 'kept' }] }));
	await expect.element(page.getByText(/HOUDINI_PATH is empty/)).toBeVisible();
	await group.getByRole('button', { name: 'hpath', exact: true }).click();
	expect(read()).toEqual({ env: [{ OTHER: 'kept' }], hpath: '' });
	await page.getByLabelText('hpath', { exact: true }).fill('D:/tools');
	await expect.element(page.getByText(/hpath is empty/)).not.toBeInTheDocument();
});

it('marks only modified package keys and clears markers on revert', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const input = page.getByLabelText('Corrected package manifest JSON');
	const enable = page.getByRole('button', { name: /^enable:/ });
	const path = page.getByRole('button', { name: 'Top-level load paths' });
	await input.fill('{"hpath":"$TOOLS","enable":true}');
	await expect.element(path).toHaveAccessibleDescription('Modified');
	await expect.element(path.getByTitle('modified')).toBeVisible();
	await expect.element(enable).not.toHaveAccessibleDescription('Modified');
	await enable.click();
	await expect.element(enable).toHaveAccessibleDescription('Modified');
	await input.fill('{"enable":true}');
	await expect.element(enable).not.toHaveAccessibleDescription('Modified');
	await expect.element(path).not.toHaveAccessibleDescription('Modified');
});

it('keeps Conditional open when Any OS removes the last restriction', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	const mode = page.getByRole('group', { name: 'Load package' });
	const conditional = mode.getByRole('button', { name: 'Conditional' });
	await conditional.click();
	await page.getByRole('radio', { name: 'Linux' }).click();
	await page.getByRole('radio', { name: 'Any OS' }).click();
	await expect.element(conditional).toHaveAttribute('aria-pressed', 'true');
	await expect.element(page.getByLabelText('From', { exact: true })).toBeVisible();
	expect(
		JSON.parse(
			(page.getByLabelText('Corrected package manifest JSON').element() as HTMLTextAreaElement)
				.value
		)
	).toEqual({ enable: true });
	await mode.getByRole('button', { name: 'Enabled' }).click();
	await expect.element(conditional).toHaveAttribute('aria-pressed', 'false');
});

it('starts a separate version from a linked config and optionally carries local edits into its manifest', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: /Open config/ }).click();
	await page.getByRole('button', { name: /MOPS\.json/ }).click();
	const editor = page.getByLabelText('Corrected package manifest JSON');
	await editor.fill('{"enable":false,"hpath":"$CUSTOM"}');
	await page.getByRole('button', { name: /Tag v2/ }).click();
	await expect.element(editor).toHaveValue('{"hpath":"$MOPS"}');
	await page.getByRole('button', { name: 'Use existing config' }).click();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: /MOPS\.json/ })
		.click();
	await expect
		.poll(() => JSON.parse((editor.element() as HTMLTextAreaElement).value).enable)
		.toBe(false);
	await page.getByRole('button', { name: /MOPS\.json/ }).click();
	await expect.element(editor).toHaveValue('{"enable":false,"hpath":"$CUSTOM"}');
});
it('selects the newest installed series numerically on a blank draft', async () => {
	api.mockResolvedValueOnce({
		discovery: {
			...data,
			installs: [
				{ ...installs[0], id: 'old', version: '9.5' },
				...installs,
				{ ...installs[1], id: 'new', version: '21.5' }
			]
		}
	});
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'Blank config' }).click();
	await expect
		.element(page.getByRole('button', { name: '21.5', exact: true }))
		.toHaveAttribute('aria-pressed', 'true');
	await expect
		.element(page.getByRole('button', { name: '21.0', exact: true }))
		.toHaveAttribute('aria-pressed', 'false');
});

it('keeps version choices and targets interactive while ignoring late responses', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: /Open config/ }).click();
	await page.getByRole('button', { name: /MOPS\.json/ }).click();
	const tag = page.getByRole('button', { name: /Tag v2/ });
	await tag.click();
	const branch = page.getByRole('button', { name: /Branch main/ });
	await expect.element(branch).toBeVisible();
	let finish!: (result: unknown) => void;
	api.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			})
	);
	await branch.click();
	await expect.element(branch).toHaveAttribute('aria-pressed', 'true');
	await expect.element(page.getByRole('status', { name: 'Loading version config' })).toBeVisible();
	await expect.element(page.getByRole('button', { name: 'Apply changes' })).toBeDisabled();
	await expect.element(page.getByRole('button', { name: 'Blank config' })).toBeEnabled();
	await page.getByRole('button', { name: '21.0.559', exact: true }).click();
	await page.getByRole('button', { name: /Fix shelves/ }).click();
	await expect
		.element(page.getByLabelText('Corrected package manifest JSON'))
		.toHaveValue('{"hpath":"$MOPS"}');
	finish({ revision: { text: '{}', ref: 'main' } });
	await expect
		.element(page.getByRole('button', { name: /Fix shelves/ }))
		.toHaveAttribute('aria-pressed', 'true');
	await expect
		.element(page.getByRole('button', { name: '21.0.559', exact: true }))
		.toHaveAttribute('aria-pressed', 'true');
	await expect
		.element(page.getByLabelText('Corrected package manifest JSON'))
		.toHaveValue('{"hpath":"$MOPS"}');
});
