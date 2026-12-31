import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, rename, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, it, expect, vi } from 'vitest';
import {
	loadHoudiniDiscoverySnapshot,
	scanHoudiniWorkspace,
	parseHconfigOutput
} from './discovery';
import { recycleCheckout } from './recycle';
vi.mock('./recycle', () => ({ recycleCheckout: vi.fn() }));
import { packageWorkspace } from './package-workspace';
import type { HoudiniDiscoveryResponse } from '../../houdini/types';
import type { PackageDraft } from '../../houdini/workspace';

vi.mock('./discovery', async (importActual) => ({
	...(await importActual<typeof import('./discovery')>()),
	loadHoudiniDiscoverySnapshot: vi.fn(),
	scanHoudiniWorkspace: vi.fn()
}));
const run = promisify(execFile);
const temporary: string[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	for (const dir of temporary.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture(invertedRule = false) {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-swap-'));
	temporary.push(root);
	vi.stubEnv('HPM_DISCOVERY_SNAPSHOT_PATH', path.join(root, 'state', 'snapshot.json'));
	const packages = path.join(root, 'packages');
	const old = path.join(packages, 'HPMtest-v1.json');
	const first = path.join(root, 'v1');
	const dest = path.join(root, 'plugins', 'example', 'Tool', 'versions');
	const stage = path.join(root, 'stage');
	for (const dir of [packages, first, dest, stage]) await mkdir(dir, { recursive: true });
	const repository = 'https://github.com/example/Tool';
	async function git(...args: string[]) {
		return (await run('git', args, { cwd: stage, windowsHide: true })).stdout.trim();
	}
	await git('init', '-b', 'main');
	await git('remote', 'add', 'origin', repository);
	await writeFile(path.join(stage, 'Tool.json'), '{"hpath":"$TOOL"}');
	await git('add', 'Tool.json');
	await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'v2');
	const commit = await git('rev-parse', 'HEAD');
	const second = path.join(dest, commit.slice(0, 7) + '-v2');
	await rename(stage, second);
	const original =
		JSON.stringify(
			{
				...(invertedRule ? { enable: { "houdini_os == 'linux'": false } } : {}),
				env: [{ HPM_TEST_PLUGIN: first.replaceAll('\\', '/') }],
				hpath: '$HPM_TEST_PLUGIN'
			},
			null,
			2
		) + '\r\n';
	await writeFile(old, original);
	const installs = ['440', '559'].map((build) => ({
		build,
		id: build,
		version: '21.0',
		platform: 'Windows',
		packageDirectory: packages,
		packageRoots: [{ path: packages, origin: 'user' }]
	}));
	const current = {
		installs,
		plugins: [{ id: 'tool', repositoryUrl: repository, sources: [{ path: first, exists: true }] }],
		targets: installs.map((i) => ({
			installId: i.id,
			pluginId: 'tool',
			packagePath: old,
			packageFile: 'HPMtest-v1.json',
			origin: 'user',
			sourcePaths: [first],
			enabled: true
		}))
	} as unknown as HoudiniDiscoveryResponse;
	vi.mocked(scanHoudiniWorkspace).mockResolvedValue(current);
	vi.mocked(loadHoudiniDiscoverySnapshot).mockResolvedValue(current);
	await packageWorkspace({
		action: 'settings',
		root: path.join(root, 'plugins'),
		automaticCleanup: false
	});
	const { revision } = await packageWorkspace({
		action: 'revision',
		repository,
		ref: 'v2',
		local: second
	});
	expect(revision).toMatchObject({
		local: true,
		commit,
		manifest: 'Tool.json',
		generated: false,
		text: '{"hpath":"$TOOL"}'
	});
	const text = JSON.stringify({
		env: [{ HPM_TEST_PLUGIN: second.replaceAll('\\', '/') }],
		hpath: '$HPM_TEST_PLUGIN'
	});
	const draft: PackageDraft = {
		id: 'draft',
		name: 'Tool',
		file: 'HPMtest-v2.json',
		original: text,
		text,
		scopes: ['21.0.559'],
		revision,
		starter: 'upstream'
	};
	const drafts = [draft];
	const { review } = await packageWorkspace({ action: 'review', drafts });
	const apply = () => packageWorkspace({ action: 'apply', drafts, digest: review!.digest });
	return { root, original, apply, packages, first, second, old, review, current };
}

it('revalidates a review, reuses a local checkout and undoes the exact bytes of a switch', async () => {
	const { review, old, original, apply, packages, second } = await fixture();
	expect(review?.files).toHaveLength(2);
	expect(review?.checkouts).toEqual([second]);
	await writeFile(old, original + ' ');
	await expect(apply()).rejects.toThrow(/plan has changed/);
	await writeFile(old, original);
	await apply();
	const added = path.join(packages, 'HPMtest-v2.json');
	expect(JSON.parse(await readFile(added, 'utf8'))).toEqual({
		enable: "houdini_version == '21.0.559'",
		env: [{ HPM_TEST_PLUGIN: second.replaceAll('\\', '/') }],
		hpath: '$HPM_TEST_PLUGIN'
	});
	expect(JSON.parse(await readFile(old, 'utf8')).enable).toBe("houdini_version != '21.0.559'");
	await packageWorkspace({ action: 'undo' });
	expect(await readFile(old, 'utf8')).toBe(original);
	await expect(readFile(added)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await readFile(path.join(second, 'Tool.json'), 'utf8')).toBe('{"hpath":"$TOOL"}');
}, 30000);

it('archives only unreferenced clean Git checkouts and restores them with undo', async () => {
	const { second } = await fixture();
	const drafts: PackageDraft[] = [
		{
			id: 'remove',
			name: 'Tool',
			file: '',
			original: '',
			text: '',
			scopes: [],
			remove: true,
			removeVersion: second
		}
	];
	const request = { action: 'review' as const, drafts };
	const { review } = await packageWorkspace(request);
	expect(review?.removals).toEqual([second]);
	const added = path.join(second, 'untracked.txt');
	await writeFile(added, 'local changes');
	await expect(
		packageWorkspace({ action: 'apply', drafts, digest: review!.digest })
	).rejects.toThrow(/local changes/);
	await rm(added);
	await packageWorkspace({ action: 'apply', drafts, digest: review!.digest });
	await expect(readFile(path.join(second, 'Tool.json'))).rejects.toMatchObject({ code: 'ENOENT' });
	await packageWorkspace({ action: 'undo' });
	expect(await readFile(path.join(second, 'Tool.json'), 'utf8')).toBe('{"hpath":"$TOOL"}');
}, 30000);

// Optional integration test with two real Houdini binaries and an isolated preferences folder.
const native = [process.env.HPM_TEST_HFS_440, process.env.HPM_TEST_HFS_559];
it.runIf(native.every(Boolean))(
	'loads the planned version in Houdini 21.0.440 and 21.0.559',
	async () => {
		const { root, first, second, apply, packages } = await fixture(true);
		async function loaded(hfs: string) {
			const { stdout } = await run(path.join(hfs, 'bin', 'hconfig.exe'), [], {
				cwd: hfs,
				windowsHide: true,
				env: {
					...process.env,
					HFS: hfs,
					HOUDINI_PACKAGE_VERBOSE: '1',
					HOUDINI_USER_PREF_DIR: path.join(root, 'prefs', 'houdini__HVER__'),
					HSITE: '',
					HOUDINI_PACKAGE_DIR: packages
				}
			});
			const paths = (parseHconfigOutput(stdout).HOUDINI_PATH ?? '')
				.split(';')
				.map((p) => path.normalize(p).toLowerCase());
			return [first, second].filter((p) => paths.includes(p.toLowerCase()));
		}
		const read = () => Promise.all(native.map((hfs) => loaded(hfs!)));
		expect(await read()).toEqual([[first], [first]]);
		await apply();
		expect(await read()).toEqual([[first], [second]]);
		await packageWorkspace({ action: 'undo' });
		expect(await read()).toEqual([[first], [first]]);
	},
	60000
);

it('reads the manifest from the selected GitHub commit, preserves expressions and omits HPM metadata', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-remote-'));
	temporary.push(root);
	vi.stubEnv('HPM_DISCOVERY_SNAPSHOT_PATH', path.join(root, 'state', 'snapshot.json'));
	const empty = { installs: [], plugins: [], targets: [] } as unknown as HoudiniDiscoveryResponse;
	vi.mocked(loadHoudiniDiscoverySnapshot).mockResolvedValue(empty);
	const sha = '6'.repeat(40);
	const urls: string[] = [];
	vi.stubGlobal('fetch', async (url: string) => {
		urls.push(url);
		if (url.endsWith('/commits/release%2F2')) return Response.json({ sha });
		if (url.endsWith('/git/trees/' + sha + '?recursive=1'))
			return Response.json({ tree: [{ type: 'blob', path: 'config/Tool.json' }] });
		if (url.endsWith('/' + sha + '/config/Tool.json'))
			return Response.json({
				env: [{ TOOL: 'D:/upstream' }],
				hpath: '$TOOL',
				hpm: { obsolete: true }
			});
		throw Error('Wrong revision: ' + url);
	});
	const { revision } = await packageWorkspace({
		action: 'revision',
		repository: 'https://github.com/example/Tool',
		ref: 'release/2',
		root
	});
	expect(urls).toHaveLength(3);
	expect(revision?.commit).toBe(sha);
	expect(JSON.parse(revision!.text)).toEqual({
		env: [{ TOOL: path.join(root, 'versions', '6666666-release-2').replaceAll('\\', '/') }],
		hpath: '$TOOL'
	});
});

it('lists named refs and recent commit subjects without loading a manifest', async () => {
	const sha = 'b'.repeat(40);
	vi.stubGlobal('fetch', async (url: string) => {
		if (url.includes('/tags?')) return Response.json([{ name: 'v4.0', commit: { sha } }]);
		if (url.includes('/branches?')) return Response.json([{ name: 'stable', commit: { sha } }]);
		if (url.includes('/commits?'))
			return Response.json([{ sha, commit: { message: 'Fix the shelf\n\nDetails' } }]);
		throw Error('Unexpected download');
	});
	expect(
		(await packageWorkspace({ action: 'refs', repository: 'https://github.com/example/Tool' }))
			.choices
	).toEqual([
		{ ref: 'v4.0', kind: 'Tag', sha },
		{ ref: 'stable', kind: 'Branch', sha },
		{ ref: sha, kind: 'Commit', sha, summary: 'Fix the shelf' }
	]);
});

it('unlinks one shared-build file once, keeps the folder despite auto cleanup and supports undo', async () => {
	const { old, second, current, original, root } = await fixture();
	await packageWorkspace({
		action: 'settings',
		root: path.join(root, 'plugins'),
		automaticCleanup: true
	});
	current.plugins[0].sources![0].path = second;
	for (const t of current.targets) t.sourcePaths = [second];
	const selection = { pluginId: 'tool', sourcePath: second, mode: 'unlink' as const };
	const { review } = await packageWorkspace({ action: 'review-source', ...selection });
	expect(review!.files.map((f) => f.path)).toEqual([old]);
	expect(review!.removals).toEqual([]);
	const archive = await packageWorkspace({
		...selection,
		action: 'review-source',
		mode: 'archive'
	});
	expect(archive.review!.removals).toEqual([second]);
	await packageWorkspace({ action: 'apply-source', ...selection, digest: review!.digest });
	await expect(readFile(old)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await readFile(path.join(second, 'Tool.json'), 'utf8')).toBe('{"hpath":"$TOOL"}');
	await packageWorkspace({ action: 'undo' });
	expect(await readFile(old, 'utf8')).toBe(original);
	await packageWorkspace({
		action: 'apply-source',
		...selection,
		mode: 'archive',
		digest: archive.review!.digest
	});
	await expect(readFile(path.join(second, 'Tool.json'))).rejects.toMatchObject({ code: 'ENOENT' });
	await packageWorkspace({ action: 'undo' });
	expect(await readFile(old, 'utf8')).toBe(original);
	expect(await readFile(path.join(second, 'Tool.json'), 'utf8')).toBe('{"hpath":"$TOOL"}');
}, 30000);
it('blocks removal of a config shared with another source', async () => {
	const { first, current } = await fixture();
	current.targets[1].sourcePaths!.push('D:/other');
	await expect(
		packageWorkspace({
			action: 'review-source',
			pluginId: 'tool',
			sourcePath: first,
			mode: 'unlink'
		})
	).rejects.toThrow('another source');
}, 30000);

it('keeps configs when disabling and rolls back if the Recycle Bin declines the source', async () => {
	const { old, original, current, second } = await fixture();
	current.plugins[0].sources![0].path = second;
	for (const t of current.targets) t.sourcePaths = [second];
	const selection = { pluginId: 'tool', sourcePath: second, mode: 'disable' as const };
	const disabled = await packageWorkspace({ action: 'review-source', ...selection });
	expect(JSON.parse(disabled.review!.files[0].after!).enable).toBe(false);
	const recycle = { ...selection, mode: 'recycle' as const };
	const { review } = await packageWorkspace({ ...recycle, action: 'review-source' });
	await expect(
		packageWorkspace({ ...recycle, action: 'apply-source', digest: disabled.review!.digest })
	).rejects.toThrow('plan has changed');
	expect(recycleCheckout).not.toHaveBeenCalled();
	vi.mocked(recycleCheckout).mockRejectedValueOnce(Error('Cancelled'));
	await expect(
		packageWorkspace({ ...recycle, action: 'apply-source', digest: review!.digest })
	).rejects.toThrow('Cancelled');
	expect(recycleCheckout).toHaveBeenCalledWith(second);
	expect(await readFile(old, 'utf8')).toBe(original);
}, 30000);
