import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readdir, readFile, lstat, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { discoverySnapshotPath, normalizeRepositoryUrl } from './discovery.js';
import { versionPayloadDestination, ensureVersionedGitCheckout } from './git-checkout.js';
import {
	parseGithubRepositoryUrl,
	githubRevision,
	isPossiblePackageFile,
	fetchGithubFile
} from '../plugin-discovery/github.js';
import { configObject, changeKey, retarget } from '../../houdini/config-text.js';
import { inspectPackageConfig } from '../../houdini/package-ingester.js';
import type { HoudiniDiscoveryResponse } from '../../houdini/types.js';
import type {
	PackageSettings,
	Revision,
	StoredVersion,
	WorkspaceRequest
} from '../../houdini/workspace.js';
const run = promisify(execFile);
export function storagePath(name: string) {
	return path.join(path.dirname(discoverySnapshotPath()), name);
}
export async function optionalText(file: string) {
	try {
		return await readFile(file, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw e;
	}
}
export async function writeState(name: string, value: unknown) {
	const file = storagePath(name);
	await mkdir(path.dirname(file), { recursive: true });
	const tmp = file + '.' + randomUUID();
	await writeFile(tmp, JSON.stringify(value), { flag: 'wx' });
	await rename(tmp, file);
}
export function key(file: string) {
	const p = path.resolve(file);
	return process.platform === 'win32' ? p.toLowerCase() : p;
}
export function within(root: string, file: string) {
	const rel = path.relative(root, file);
	return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
export function absolute(root: string) {
	if (!path.isAbsolute(root) || path.resolve(root) === path.parse(root).root)
		throw Error('Choose an absolute plugin folder below the drive root.');
	return path.resolve(root);
}
export async function settings(current: HoudiniDiscoveryResponse): Promise<PackageSettings> {
	const raw = await optionalText(storagePath('storage.json'));
	if (raw) return JSON.parse(raw);
	const prefs = current.installs[0]?.userPreferences;
	const home = prefs ? path.dirname(prefs) : path.join(os.homedir(), 'Documents');
	return { root: path.join(home, 'HPM', 'plugins'), locations: [], automaticCleanup: false };
}
async function directories(root: string) {
	try {
		return (await readdir(root, { withFileTypes: true }))
			.filter((e) => e.isDirectory())
			.map((e) => path.join(root, e.name));
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw e;
	}
}
async function git(directory: string, ...args: string[]) {
	const result = (
		await run('git', ['-C', directory, ...args], {
			windowsHide: true,
			timeout: 8000,
			encoding: 'utf8'
		})
	).stdout;
	return args[0] === 'show' ? result : result.trim();
}
export async function inventory(
	current: HoudiniDiscoveryResponse,
	prefs: PackageSettings
): Promise<StoredVersion[]> {
	const roots = new Set(prefs.locations);
	for (const owner of await directories(prefs.root)) {
		roots.add(owner);
		for (const repo of await directories(owner))
			if (path.basename(repo) !== 'versions') roots.add(repo);
	}
	const found: StoredVersion[] = [];
	for (const root of roots) {
		for (const directory of await directories(path.join(root, 'versions'))) {
			if (!/^[\da-f]{7}(?:-|$)/i.test(path.basename(directory))) continue;
			try {
				if (!(await lstat(path.join(directory, '.git'))).isDirectory()) continue;
				const [commit, url, dirty] = await Promise.all([
					git(directory, 'rev-parse', 'HEAD'),
					git(directory, 'config', '--get', 'remote.origin.url'),
					git(directory, 'status', '--porcelain', '--ignored')
				]);
				const repository = normalizeRepositoryUrl(url);
				if (!repository || !commit.startsWith(path.basename(directory).slice(0, 7))) continue;
				const references = [
					...new Set(
						current.targets.flatMap((t) =>
							t.packagePath && t.sourcePaths?.some((p) => within(directory, p))
								? [t.packagePath]
								: []
						)
					)
				];
				const version = path.basename(directory).slice(8) || commit.slice(0, 10);
				found.push({ directory, commit, repository, version, references, clean: !dirty });
			} catch {
				continue;
			}
		}
	}
	return found;
}

export async function prepareRevision(
	request: Extract<WorkspaceRequest, { action: 'revision' }>,
	current: HoudiniDiscoveryResponse
): Promise<Revision> {
	const prefs = await settings(current);
	const local = request.local
		? (await inventory(current, prefs)).find((v) => v.directory === request.local)
		: undefined;
	if (request.local && !local) throw Error('This checkout is no longer available.');
	if (request.commit && !/^[a-f0-9]{40}$/i.test(request.commit))
		throw Error('Reload the selected revision.');
	const { repository, commit, files } = local
		? {
				repository: parseGithubRepositoryUrl(local.repository),
				commit: local.commit,
				files: (await git(local.directory, 'ls-tree', '-rz', '--name-only', local.commit))
					.split('\0')
					.filter(isPossiblePackageFile)
			}
		: await githubRevision(request.repository, request.commit ?? request.ref);
	if (request.commit && request.commit !== commit)
		throw Error('The selected checkout has changed. Reload it before editing.');
	const root = local
		? path.dirname(path.dirname(local.directory))
		: absolute(request.root || path.join(prefs.root, repository.owner, repository.repository));
	const ref = local?.version ?? request.ref;
	const directory = local?.directory ?? versionPayloadDestination(root, commit, ref);
	let manifest = request.manifest ?? '';
	let text = '';
	if (manifest && !files.includes(manifest))
		throw Error('Select a manifest present at this revision.');
	if (request.manifest !== '') {
		const choices = manifest ? [manifest] : files.slice(0, 12);
		for (const file of choices) {
			const raw = local
				? await git(directory, 'show', commit + ':' + file)
				: await fetchGithubFile(repository, commit, file);
			if (!manifest && !inspectPackageConfig(raw).recognized) continue;
			manifest = file;
			text = raw;
			try {
				if ('hpm' in configObject(raw)) text = changeKey(raw, ['hpm'], undefined);
				text = retarget(text, directory);
			} catch {
				/* Keep invalid source available for manual repair. */
			}
			break;
		}
	}
	if (!manifest) text = JSON.stringify({ hpath: directory.replaceAll('\\', '/') }, null, 2);
	return {
		repository: repository.url,
		ref,
		local: !!local,
		root,
		directory,
		commit,
		files,
		manifest,
		text,
		generated: !manifest
	};
}
export function validateRevision(r: Revision) {
	const parsed = parseGithubRepositoryUrl(r.repository);
	if (
		!/^[a-f0-9]{40}$/i.test(r.commit) ||
		!r.ref ||
		!within(r.root, r.directory) ||
		key(r.directory) !== key(versionPayloadDestination(absolute(r.root), r.commit, r.ref)) ||
		parsed.url !== r.repository
	)
		throw Error('Reload the requested Git revision.');
}
export async function download(r: Revision, signal?: AbortSignal) {
	validateRevision(r);
	const versions = path.join(r.root, 'versions');
	for (const p of [r.root, versions, r.directory]) {
		const st = await lstat(p).catch((e) => {
			if (e.code !== 'ENOENT') throw e;
		});
		if (st && (!st.isDirectory() || st.isSymbolicLink()))
			throw Error('Choose a regular storage directory.');
	}
	if ((await directories(versions)).some((d) => key(d) === key(r.directory))) {
		const origin = normalizeRepositoryUrl(
			await git(r.directory, 'config', '--get', 'remote.origin.url')
		);
		if (
			origin?.toLowerCase() !== r.repository.toLowerCase() ||
			(await git(r.directory, 'rev-parse', 'HEAD')) !== r.commit
		)
			throw Error('The existing folder contains a different checkout.');
		return;
	}
	if (r.local) throw Error('Local checkout missing.');
	const result = await ensureVersionedGitCheckout(
		r.repository,
		r.commit,
		r.root,
		signal,
		r.commit,
		undefined,
		undefined,
		undefined,
		r.ref
	);
	if (key(result.payloadPath) !== key(r.directory))
		throw Error('Checkout location changed after review.');
}
