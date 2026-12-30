import { it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { evaluateEnable, excludeScopes, scopeExpression } from '../../houdini/activation';
import { readPackageConfigs, resolvePackagePaths } from './discovery';
it('preserves the platform rule and leaves future builds on v1', () => {
	const rule = excludeScopes("houdini_os == 'windows' and houdini_version == '21.0'", ['21.0.559']);
	for (const [v, a, b] of [
		['21.0.440', true, false],
		['21.0.559', false, true],
		['21.0.700', true, false],
		['21.5.110', false, false]
	] as const) {
		const vars = { houdini_version: v, houdini_os: 'windows' };
		expect(evaluateEnable(rule, vars)).toBe(a);
		expect(evaluateEnable(scopeExpression(['21.0.559']), vars)).toBe(b);
	}
	expect(evaluateEnable(rule, { houdini_version: '21.0.440', houdini_os: 'linux' })).toBe(false);
	expect(evaluateEnable(rule, { houdini_version: '21.0.440' })).toBeUndefined();
	expect(excludeScopes({ "houdini_os == 'linux'": false }, ['21.0.559'])).toEqual({
		"(houdini_os == 'linux') or (houdini_version == '21.0.559')": false
	});
	expect(() =>
		excludeScopes({ "houdini_version == '20'": false, "houdini_os == 'linux'": true }, ['20.5'])
	).toThrow(/conditional/);
});
it('resolves conditional env entries and path operations per build', () => {
	const p = path.join(os.tmpdir(), 'packages');
	const config = {
		env: [
			{ var: 'ROOT', value: '$HOUDINI_PACKAGE_PATH/..' },
			{
				TOOL: [
					{ "houdini_version == '21.0.440'": '$ROOT/v1' },
					{ "houdini_version == '21.0.559'": '$ROOT/v2' }
				]
			}
		],
		hpath: ['${TOOL-$ROOT/fallback}', { method: 'append', value: '$ROOT/site' }]
	};
	for (const [v, name] of [
		['21.0.440', 'v1'],
		['21.0.559', 'v2'],
		['22.0.1', 'fallback']
	]) {
		expect(resolvePackagePaths(config, { houdini_version: v }, p)).toEqual([
			path.join(os.tmpdir(), name),
			path.join(os.tmpdir(), 'site')
		]);
	}
});
it('keeps same-named configs separate and groups renamed versions by Git remote', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-scope-'));
	try {
		const dirs = [path.join(root, 'user'), path.join(root, 'shared')];
		const cache = new Map();
		for (const [i, dir] of dirs.entries()) {
			const source = path.join(root, 'v' + i);
			await mkdir(source);
			await mkdir(dir);
			cache.set(
				source.toLowerCase() + '|local',
				Promise.resolve({
					repositoryUrl: 'https://github.com/example/test',
					ref: 'v' + i,
					commit: i ? '1111111' : '2222222'
				})
			);
			await writeFile(path.join(dir, 'Tool.json'), JSON.stringify({ hpath: source, enable: !!i }));
			if (i)
				await writeFile(
					path.join(dir, 'Tool-v2.json'),
					JSON.stringify({ hpath: source, enable: false })
				);
		}
		const configs = await readPackageConfigs(
			dirs.map((directory) => ({ directory, origin: 'user' })),
			'21.0',
			{},
			cache,
			{ syncRemoteGit: false }
		);
		expect(configs.size).toBe(3);
		expect([...configs.values()].map((c) => [c.plugin.id, c.enabled, c.resolvedVersion])).toEqual(
			expect.arrayContaining([
				['repo:https://github.com/example/test', false, 'v0'],
				['repo:https://github.com/example/test', true, 'v1'],
				['repo:https://github.com/example/test', false, 'v1']
			])
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
