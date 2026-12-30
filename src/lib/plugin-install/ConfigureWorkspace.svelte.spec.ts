import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ConfigureWorkspace from './ConfigureWorkspace.svelte';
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
	plugins: [{ id: 'm', repositoryUrl: repo }],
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
		if (req.action === 'revision')
			return {
				revision: {
					repository: repo,
					ref: req.ref,
					commit: '2'.repeat(40),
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
					files: [],
					removals: [],
					digest: 'abc'
				}
			};
		throw Error('Unexpected write');
	});
});
afterEach(() => {
	cleanup();
	localStorage.removeItem('hpm.package-drafts.v2');
});
it('requires a starter and sends only the requested build for review without writing', async () => {
	render(ConfigureWorkspace);
	await page.getByRole('button', { name: 'From GitHub', exact: true }).click();
	await page.getByLabelText('Public repository').fill(repo);
	await page.getByLabelText('Tag, branch or commit').fill('v2');
	await page.getByRole('button', { name: 'Configure revision' }).click();
	await expect.element(page.getByText('Choose your starting config')).toBeVisible();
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
	await page.getByRole('combobox', { name: 'Preview OS' }).selectOptions('linux');
	const summary = document.querySelector<HTMLElement>('.report summary')!;
	expect(summary.textContent).toMatch(/linux.*Enabled.*1 resolved/s);
	summary.click();
	await expect.element(page.getByText('/tools/linux', { exact: true })).toBeVisible();
	await expect.element(edit).toHaveValue(JSON.stringify(config));
	await page.getByText('Limit to Houdini versions or OS').click();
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
});
