import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import PackageConfigControls from './PackageConfigControls.svelte';

describe('PackageConfigControls.svelte', () => {
	it('warns when the HPM plugin folder does not exist and identifies the fallback parent', () => {
		const hpmDestination = 'C:/Users/test/Documents/HPM/plugins/houdini-tools';
		render(PackageConfigControls, {
			config: { hpath: 'C:/plugins/houdini-tools' },
			destinationChoice: hpmDestination,
			hpmPluginDestination: hpmDestination,
			hpmPluginFolderExists: false,
			hpmPluginParentPath: 'C:/Users/test/Documents/HPM/plugins',
			remoteSourceOptions: [hpmDestination],
			onOpenHpmPluginFolder: () => {}
		});

		const warning = document.querySelector<HTMLElement>('.package-config-hpm-folder-warning');
		expect(warning).not.toBeNull();
		expect(warning?.title).toContain(hpmDestination);
		expect(warning?.title).toContain('C:/Users/test/Documents/HPM/plugins');
		expect(warning?.getAttribute('aria-label')).toContain('does not exist');
	});

	it('shows a validation spinner beside the Path selector while checking', async () => {
		render(PackageConfigControls, {
			config: { hpath: 'C:/plugins/demo' },
			pathAlias: 'hpath',
			livePathValidationState: 'validating'
		});

		await expect.element(page.getByRole('status', { name: 'Checking path' })).toBeInTheDocument();
		await expect
			.element(page.getByRole('status', { name: 'Checking custom plugin destination' }))
			.toBeInTheDocument();
	});

	it('recognizes hpath in incoming configs and keeps it active while choosing HOUDINI_PATH', async () => {
		let nextConfig: Record<string, unknown> | undefined;
		render(PackageConfigControls, {
			config: {
				AvDemeisen: { shortname: 'ADEM' },
				JernauGurgeh: { shortname: 'JGUR' },
				hpath: 'C:/Users/ariff/Documents/HPM/plugins/qlib'
			},
			pathAlias: 'hpath',
			onChange: (config) => (nextConfig = config)
		});

		await expect
			.element(page.getByRole('button', { name: 'Path: Choose plugin destination' }))
			.toHaveAttribute('aria-pressed', 'true');
		const aliasSelect = page.getByRole('combobox', { name: 'Path package key' });
		await aliasSelect.selectOptions('HOUDINI_PATH');
		await expect.element(aliasSelect).toHaveValue('HOUDINI_PATH');
		expect(nextConfig).toBeUndefined();
		await expect
			.element(page.getByRole('button', { name: 'Path: Choose plugin destination' }))
			.toHaveAttribute('aria-pressed', 'true');
	});

	it('syncs initial keyword toggles from an incoming config', async () => {
		render(PackageConfigControls, {
			config: {
				enable: false,
				load_package_once: true,
				env: [{ TOOL_ROOT: 'C:/tool' }],
				hpath: 'C:/plugins/demo'
			}
		});

		await expect
			.element(page.getByRole('button', { name: /^enable:/ }))
			.toHaveAttribute('aria-pressed', 'true');
		await expect
			.element(page.getByRole('button', { name: /^load_package_once:/ }))
			.toHaveAttribute('aria-pressed', 'true');
		await expect
			.element(page.getByRole('button', { name: /^env:/ }))
			.toHaveAttribute('aria-pressed', 'true');
		await expect
			.element(page.getByRole('button', { name: 'Path: Choose plugin destination' }))
			.toHaveAttribute('aria-pressed', 'true');
	});

	it('excludes managed HPM and version keys from preserved keys', async () => {
		render(PackageConfigControls, {
			config: {
				hpm: { managed: true },
				version: 'v1.0.0',
				custom_uncontrolled_key: 'unchanged'
			},
			pathAlias: 'hpath'
		});

		await expect
			.element(page.getByText('custom_uncontrolled_key', { exact: true }))
			.toBeInTheDocument();
		await expect.element(page.getByText('hpm', { exact: true })).not.toBeInTheDocument();
		await expect.element(page.getByText('version', { exact: true })).not.toBeInTheDocument();
	});

	it('does not show the Path card when no path key exists', async () => {
		render(PackageConfigControls, {
			config: { enable: true },
			pathAlias: 'hpath'
		});

		expect(
			document.querySelector('.package-config-path-card:not(.package-config-destination-fallback)')
		).toBeNull();
		expect(document.querySelector('.package-config-destination-fallback')).toBeNull();
		await expect
			.element(page.getByText('Parsed from config', { exact: true }))
			.not.toBeInTheDocument();
	});

	it('uses the same path value font across destination options', async () => {
		render(PackageConfigControls, {
			config: { hpath: 'C:/plugins/parsed' },
			destinationChoice: 'custom',
			customDestination: 'C:/plugins/parsed',
			remoteSourceOptions: ['C:/plugins/discovered'],
			existingPluginPathOptions: ['C:/plugins/existing']
		});

		const remoteValue = page.getByText('C:/plugins/discovered', { exact: true }).element();
		const existingSelect = page
			.getByRole('combobox', { name: 'Existing plugin config path' })
			.element();
		const customInput = page.getByRole('textbox', { name: 'Custom plugin destination' }).element();

		for (const element of [remoteValue, existingSelect, customInput]) {
			const style = getComputedStyle(element);
			expect(style.fontFamily).toContain('Cascadia Code');
			expect(style.fontSize).toBe('11px');
		}
	});

	it('offers existing plugin config paths in a selector', async () => {
		let destinationChoice: string | undefined;
		render(PackageConfigControls, {
			config: { hpath: 'C:/plugins/current' },
			destinationChoice: 'C:/plugins/current',
			existingPluginPathOptions: ['C:/plugins/current', 'C:/plugins/shared'],
			onDestinationChange: (choice) => (destinationChoice = choice)
		});

		const pathSelect = page.getByRole('combobox', { name: 'Existing plugin config path' });
		await expect.element(pathSelect).toHaveValue('C:/plugins/current');
		await pathSelect.selectOptions('C:/plugins/shared');
		expect(destinationChoice).toBe('C:/plugins/shared');
	});

	it('makes the whole boolean control card toggleable', async () => {
		let nextConfig: Record<string, unknown> | undefined;
		render(PackageConfigControls, {
			config: { enable: true },
			onChange: (config) => (nextConfig = config)
		});

		const heading = page.getByText('Enable package', { exact: true }).element();
		const card = heading.closest('section');
		expect(card).not.toBeNull();
		card!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		expect(nextConfig).toEqual({ enable: false });
	});

	it('removes and restores the Path key when toggled', async () => {
		let nextConfig: Record<string, unknown> | undefined;
		render(PackageConfigControls, {
			config: { path: 'C:/plugins/demo', enable: true },
			destinationChoice: 'custom',
			customDestination: 'C:/plugins/demo',
			pathAlias: 'hpath',
			onChange: (config) => (nextConfig = config)
		});

		await page.getByRole('button', { name: 'Path: Choose plugin destination' }).click();
		expect(nextConfig).toEqual({ enable: true });
		expect(
			document.querySelector('.package-config-path-card:not(.package-config-destination-fallback)')
		).toBeNull();

		await page.getByRole('button', { name: 'Path: Choose plugin destination' }).click();
		expect(nextConfig).toEqual({ enable: true, hpath: 'C:/plugins/demo' });
		expect(
			document.querySelector('.package-config-path-card:not(.package-config-destination-fallback)')
		).not.toBeNull();
	});

	it('syncs the Path package key alias through its callback', async () => {
		let selectedAlias: 'hpath' | 'HOUDINI_PATH' | undefined;
		render(PackageConfigControls, {
			config: { hpath: 'C:/plugins/demo' },
			pathAlias: 'hpath',
			onPathAliasChange: (alias) => (selectedAlias = alias)
		});

		const aliasSelect = page.getByRole('combobox', { name: 'Path package key' });
		await aliasSelect.selectOptions('HOUDINI_PATH');
		await expect.element(aliasSelect).toHaveValue('HOUDINI_PATH');
		expect(selectedAlias).toBe('HOUDINI_PATH');
	});

	it('shows a warning icon that enables Env for HOUDINI_PATH', async () => {
		let nextConfig: Record<string, unknown> | undefined;
		render(PackageConfigControls, {
			config: { enable: true, hpath: 'C:/plugins/demo' },
			pathAlias: 'HOUDINI_PATH',
			destinationChoice: 'custom',
			customDestination: 'C:/plugins/demo',
			onChange: (config) => (nextConfig = config)
		});

		const warningIcon = page.getByRole('button', { name: 'Enable Env for HOUDINI_PATH' });
		await expect
			.element(warningIcon)
			.toHaveAttribute('title', 'Enable Env control for HOUDINI_PATH');
		await warningIcon.click();
		expect(nextConfig).toEqual({
			enable: true,
			env: [{ HOUDINI_PATH: 'C:/plugins/demo' }]
		});
	});

	it('updates known values while preserving unknown keys', async () => {
		let nextConfig: Record<string, unknown> | undefined;

		render(PackageConfigControls, {
			config: {
				enable: false,
				env: [{ TOOL_ROOT: '$HOME/tool' }],
				custom_setting: { keep: true }
			},
			onChange: (config: Record<string, unknown>) => (nextConfig = config)
		});

		await page.getByRole('checkbox', { name: 'Enable package' }).click();

		await expect.element(page.getByText('custom_setting')).toBeInTheDocument();
		expect(nextConfig).toEqual({
			enable: true,
			env: [{ TOOL_ROOT: '$HOME/tool' }],
			custom_setting: { keep: true }
		});
	});

	it('disables a keyword while preserving its card state', async () => {
		let changeCount = 0;

		render(PackageConfigControls, {
			config: {},
			onChange: () => changeCount++
		});

		const keyword = page.getByRole('button', {
			name: 'enable: Optional. Controls whether Houdini loads this package; packages are loaded by default.'
		});
		await keyword.click();

		await expect.element(keyword).toHaveAttribute('aria-pressed', 'true');
		await expect.element(keyword).toHaveClass('is-active');
		expect(changeCount).toBe(1);

		await page.getByRole('checkbox', { name: 'Enable package' }).click();
		await keyword.click();

		await expect.element(keyword).toHaveAttribute('aria-pressed', 'false');
		await expect.element(keyword).not.toHaveClass('is-active');
		await expect.element(page.getByText('Enable package', { exact: true })).not.toBeInTheDocument();

		await keyword.click();
		await expect.element(keyword).toHaveAttribute('aria-pressed', 'true');
		await expect
			.element(page.getByRole('checkbox', { name: 'Enable package' }))
			.toBeInTheDocument();
		expect(changeCount).toBe(4);
	});

	it('updates advanced environment values with array shapes', async () => {
		let nextConfig: Record<string, unknown> | undefined;

		render(PackageConfigControls, {
			config: {
				env: [
					{
						TOOL_ROOT: [{ "houdini_os == 'windows'": '$HOME/tool' }]
					}
				]
			},
			onChange: (config: Record<string, unknown>) => (nextConfig = config)
		});

		const editor = page.getByRole('textbox', { name: 'Advanced JSON value' });
		const nextValue = '[{"houdini_os == \'linux\'":"$HOME/linux"}]';
		await editor.fill(nextValue);

		expect(nextConfig).toEqual({
			env: [{ TOOL_ROOT: [{ "houdini_os == 'linux'": '$HOME/linux' }] }]
		});

		await page.getByRole('button', { name: 'Undo environment changes' }).click();
		expect(nextConfig?.env).toEqual([{ TOOL_ROOT: [{ "houdini_os == 'windows'": '$HOME/tool' }] }]);
		await page.getByRole('button', { name: 'Redo environment changes' }).click();
		expect(nextConfig?.env).toEqual([{ TOOL_ROOT: [{ "houdini_os == 'linux'": '$HOME/linux' }] }]);
	});

	it('updates keyword values and environment names while typing', async () => {
		let nextConfig: Record<string, unknown> | undefined;

		render(PackageConfigControls, {
			config: {
				requires: 'houdini',
				env: [{ TOOL_ROOT: '$HOME/tool', EXTRA: 'value' }]
			},
			onChange: (config: Record<string, unknown>) => (nextConfig = config)
		});

		await expect
			.element(page.getByRole('table', { name: 'Environment variables' }))
			.toBeInTheDocument();
		await page.getByRole('textbox', { name: 'Value 1' }).fill('houdini-core');
		expect(nextConfig).toEqual({
			requires: 'houdini-core',
			env: [{ TOOL_ROOT: '$HOME/tool', EXTRA: 'value' }]
		});

		await page.getByRole('textbox', { name: 'Variable name' }).first().fill('TOOL_BASE');
		expect(nextConfig).toEqual({
			requires: 'houdini-core',
			env: [{ TOOL_BASE: '$HOME/tool', EXTRA: 'value' }]
		});

		await page.getByRole('button', { name: 'Remove environment variable TOOL_BASE' }).click();
		expect(nextConfig).toEqual({
			requires: 'houdini-core',
			env: [{ EXTRA: 'value' }]
		});

		await page.getByRole('button', { name: 'Add variable' }).click();
		expect(nextConfig).toEqual({
			requires: 'houdini-core',
			env: [{ EXTRA: 'value' }, { NEW_VARIABLE: '' }]
		});

		await page.getByRole('button', { name: 'Undo environment changes' }).click();
		expect(nextConfig?.env).toEqual([{ EXTRA: 'value' }]);
		await page.getByRole('button', { name: 'Redo environment changes' }).click();
		expect(nextConfig?.env).toEqual([{ EXTRA: 'value' }, { NEW_VARIABLE: '' }]);

		await page.getByRole('button', { name: 'Undo environment changes' }).click();
		expect(nextConfig?.env).toEqual([{ EXTRA: 'value' }]);
		await page.getByRole('button', { name: 'Redo environment changes' }).click();
		expect(nextConfig?.env).toEqual([{ EXTRA: 'value' }, { NEW_VARIABLE: '' }]);
	});
});
