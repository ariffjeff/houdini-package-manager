import { it, expect, afterEach } from 'vitest';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { HoudiniDiscoveryResponse } from '../../houdini/types';
import type { PackageDraft } from '../../houdini/workspace';
import { retarget } from '../../houdini/config-text';
import { reviewPackages } from './package-plan';
import { applyChanges } from './package-workspace';
const temps: string[] = [];
afterEach(async () => {
	for (const root of temps.splice(0)) await rm(root, { recursive: true, force: true });
});
async function setup() {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-review-'));
	temps.push(root);
	const repository = 'https://github.com/example/MOPS';
	const installs = ['440', '559'].map((build) => ({
		build,
		id: build,
		version: '21.0',
		platform: 'Windows',
		packageDirectory: root,
		packageRoots: [{ path: root, origin: 'user' }]
	}));
	const old = path.join(root, 'MOPS.json');
	const original = JSON.stringify({
		enable: "houdini_os == 'windows'",
		hpath: ['$MOPS'],
		env: [{ MOPS: 'D:/plugins/v1' }]
	});
	await writeFile(old, original);
	const current = {
		installs,
		plugins: [{ id: 'mops', repositoryUrl: repository }],
		targets: installs.map((i) => ({
			pluginId: 'mops',
			installId: i.id,
			packagePath: old,
			packageFile: 'MOPS.json',
			origin: 'user',
			enabled: true
		}))
	} as unknown as HoudiniDiscoveryResponse;
	const directory = path.join(root, 'versions', '2222222-v2');
	const text = retarget('{"env":[{"MOPS":"D:/upstream"}],"hpath":["$MOPS"]}', directory);
	const draft: PackageDraft = {
		name: 'MOPS',
		id: 'v2',
		file: 'MOPS-v2.json',
		text,
		original: text,
		scopes: ['21.0.559'],
		revision: {
			root,
			directory,
			repository,
			commit: '2'.repeat(40),
			ref: 'v2',
			manifest: 'MOPS.json',
			files: ['MOPS.json'],
			text,
			generated: false
		}
	};
	return { current, draft, original, old, root };
}
it('switches just one build and commits the reviewed text once per shared folder', async () => {
	const { current, draft, original, old, root } = await setup();
	const plan = await reviewPackages(current, [draft]);
	expect(plan.files).toHaveLength(2);
	expect(await readFile(old, 'utf8')).toBe(original);
	await applyChanges({ ...plan, moves: [] }, async () => {});
	expect(JSON.parse(await readFile(old, 'utf8')).enable).toBe(
		"(houdini_os == 'windows') and (houdini_version != '21.0.559')"
	);
	const file = await readFile(path.join(root, 'MOPS-v2.json'), 'utf8');
	expect(JSON.parse(file)).toEqual({
		enable: "houdini_version == '21.0.559'",
		env: [{ MOPS: path.join(root, 'versions', '2222222-v2').replaceAll('\\', '/') }],
		hpath: ['$MOPS']
	});
	expect(file).toBe(plan.files[0].after);
});
it('rejects overlapping drafts, collisions and changed files and permits download only', async () => {
	const { current, draft, old } = await setup();
	await expect(
		reviewPackages(current, [draft, { ...draft, file: 'other.json', scopes: ['21.0'] }])
	).rejects.toThrow(/twice/);
	await expect(reviewPackages(current, [{ ...draft, file: 'MOPS.json' }])).rejects.toThrow(
		/exists/
	);
	await expect(
		reviewPackages(current, [{ ...draft, source: old, sourceText: '{}' }])
	).rejects.toThrow(/outside/);
	const result = await reviewPackages(current, [{ ...draft, downloadOnly: true, scopes: [] }]);
	expect(result.files).toEqual([]);
	expect(result.checkouts).toHaveLength(1);
});
it('restores earlier files when a later write fails and keeps user edits', async () => {
	const { current, draft, old, root } = await setup();
	const plan = await reviewPackages(current, [draft]);
	await writeFile(old, '{"user":true}');
	await expect(applyChanges({ ...plan, moves: [] }, async () => {})).rejects.toThrow(/changed/);
	expect(await readFile(old, 'utf8')).toBe('{"user":true}');
	await expect(readFile(path.join(root, draft.file))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('reactivates an existing version on one build while keeping the other config for future builds', async () => {
	const { current, draft, root, old, original } = await setup();
	const second = path.join(root, draft.file);
	const stored = '{"enable":false,"hpath":"$MOPS"}';
	await writeFile(second, stored);
	current.targets.push(
		...current.targets.map((t) => ({
			...t,
			packageFile: draft.file,
			packagePath: second,
			enabled: false
		}))
	);
	const edit: PackageDraft = {
		...draft,
		revision: undefined,
		source: second,
		sourceText: stored,
		text: stored,
		activation: 'enable'
	};
	const plan = await reviewPackages(current, [edit]);
	expect(plan.checkouts).toEqual([]);
	expect(JSON.parse(plan.files.find((f) => f.path === second)!.after!)).toEqual({
		enable: "houdini_version == '21.0.559'",
		hpath: '$MOPS'
	});
	expect(JSON.parse(plan.files.find((f) => f.path === old)!.after!).enable).toBe(
		"(houdini_os == 'windows') and (houdini_version != '21.0.559')"
	);
	expect(await readFile(old, 'utf8')).toBe(original);
	await expect(reviewPackages(current, [{ ...edit, scopes: ['20.5'] }])).rejects.toThrow(
		/reads this file/
	);
});
it('can exclude a series from an existing config and repair malformed JSON in place', async () => {
	const { current, draft, old, original } = await setup();
	const edit: PackageDraft = {
		...draft,
		file: 'MOPS.json',
		revision: undefined,
		source: old,
		sourceText: original,
		text: original,
		activation: 'disable',
		scopes: ['21.0']
	};
	const plan = await reviewPackages(current, [edit]);
	expect(JSON.parse(plan.files[0].after!).enable).toBe(
		"(houdini_os == 'windows') and (houdini_version != '21.0')"
	);
	await writeFile(old, '{"env":');
	const repaired = await reviewPackages(current, [
		{ ...edit, activation: undefined, sourceText: '{"env":' }
	]);
	expect(repaired.files).toEqual([{ path: old, before: '{"env":', after: original }]);
});
it('does not displace a whole series when the incoming config only covers one build', async () => {
	const { current, draft } = await setup();
	const text = JSON.stringify({
		...JSON.parse(draft.text),
		enable: "houdini_version == '21.0.559'"
	});
	await expect(reviewPackages(current, [{ ...draft, text, scopes: ['21.0'] }])).rejects.toThrow(
		/only part/
	);
});

it('only checks dependencies on builds losing the referenced package and honors simultaneous edits', async () => {
	const { current, draft, root } = await setup();
	const file = path.join(root, 'Consumer.json');
	current.targets.push(
		...current.targets.map((t) => ({
			...t,
			pluginId: 'consumer',
			packagePath: file,
			packageFile: 'Consumer.json'
		}))
	);
	const optional = JSON.stringify({
		requires: { "houdini_version == '21.0.440'": 'MOPS' },
		recommends: { "houdini_os == 'windows'": 'MOPS' }
	});
	await writeFile(file, optional);
	const plan = await reviewPackages(current, [draft]);
	expect(plan.warnings).toContainEqual(
		expect.stringMatching(/consumer.json recommends MOPS on Houdini 21\.0\.559/i)
	);
	const dependent = JSON.stringify({ requires: { "houdini_version >= '21.0.559'": 'MOPS' } });
	await writeFile(file, dependent);
	await expect(reviewPackages(current, [draft])).rejects.toThrow(
		/requires MOPS on Houdini 21\.0\.559/
	);
	const edit = {
		id: 'consumer',
		name: 'Consumer',
		file: 'Consumer.json',
		source: file,
		sourceText: dependent,
		original: dependent,
		text: JSON.stringify({ enable: false, requires: 'MOPS' }),
		scopes: []
	};
	const concurrent = await reviewPackages(current, [draft, edit]);
	expect(concurrent.files).toHaveLength(3);
	expect(concurrent.warnings.join(' ')).not.toMatch(/consumer/i);
});
