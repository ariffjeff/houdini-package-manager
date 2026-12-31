import { recycleCheckout } from './recycle.js';
import { changeKey } from '../../houdini/config-text.js';
import { githubChoices } from '../plugin-discovery/github.js';
import { chooseFolder } from './choose-folder.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, lstat, rename, writeFile, unlink } from 'node:fs/promises';
import type {
	FileChange,
	PackageDraft,
	SourceRemoval,
	WorkspaceRequest,
	WorkspaceResponse
} from '../../houdini/workspace.js';
import { scanHoudiniWorkspace, loadHoudiniDiscoverySnapshot } from './discovery.js';
import {
	absolute,
	key,
	inventory,
	download,
	optionalText,
	storagePath,
	writeState,
	settings,
	prepareRevision
} from './storage.js';
import { reviewPackages } from './package-plan.js';

type ChangeSet = { files: FileChange[]; moves: { from: string; to: string }[] };
const undoFile = 'last-package-change.json';
function inverse(set: ChangeSet): ChangeSet {
	return {
		files: set.files.map((f) => ({ ...f, after: f.before, before: f.after })).reverse(),
		moves: set.moves.map((m) => ({ to: m.from, from: m.to })).reverse()
	};
}

async function replace(change: FileChange) {
	const { path: file, before, after } = change;
	if ((await optionalText(file)) !== before) throw Error('File changed after review: ' + file);
	if (before !== null && (await lstat(file)).isSymbolicLink())
		throw Error('Edit the original file instead of a link: ' + file);
	if (after === null) {
		await unlink(file);
		return;
	}
	await mkdir(path.dirname(file), { recursive: true });
	if (before === null) {
		await writeFile(file, after, { flag: 'wx' });
		return;
	}
	const tmp = file + '.' + randomUUID() + '.tmp';
	try {
		await writeFile(tmp, after, { flag: 'wx', mode: (await lstat(file)).mode });
		await rename(tmp, file);
	} finally {
		await unlink(tmp).catch(() => {});
	}
}
async function move(from: string, to: string) {
	const exists = await lstat(to).catch((e) => {
		if (e.code !== 'ENOENT') throw e;
	});
	if (exists) throw Error('Archive destination already exists: ' + to);
	await mkdir(path.dirname(to), { recursive: true });
	await rename(from, to);
}
export async function applyChanges(set: ChangeSet, save: () => Promise<void>) {
	const completed: ChangeSet = { files: [], moves: [] };
	try {
		for (const file of set.files) {
			await replace(file);
			completed.files.push(file);
		}
		for (const m of set.moves) {
			await move(m.from, m.to);
			completed.moves.push(m);
		}
		await save();
	} catch (e) {
		const rollback = inverse(completed);
		for (const m of rollback.moves) await move(m.from, m.to);
		for (const f of rollback.files) await replace(f);
		throw e;
	}
}

async function sourceDrafts(
	live: Awaited<ReturnType<typeof scanHoudiniWorkspace>>,
	request: SourceRemoval
) {
	const { sourcePath, pluginId, mode } = request;
	if (!['disable', 'unlink', 'archive', 'recycle'].includes(mode))
		throw Error('Choose a source action.');
	const plugin = live.plugins.find((p) => p.id === pluginId);
	const paths = new Set(
		plugin?.sources
			?.filter((s) => s.exists && key(s.checkoutRoot ?? s.path) === key(sourcePath))
			.map((s) => key(s.path))
	);
	const drafts = new Map<string, PackageDraft>();
	for (const t of live.targets) {
		if (t.pluginId !== pluginId || !t.packagePath || !t.sourcePaths?.some((p) => paths.has(key(p))))
			continue;
		const id = key(t.packagePath);
		if (drafts.has(id)) continue;
		if (
			live.targets.some(
				(other) =>
					other.packagePath &&
					key(other.packagePath) === id &&
					(other.origin !== 'user' ||
						other.pluginId !== pluginId ||
						other.sourcePaths?.some((p) => !paths.has(key(p))))
			)
		)
			throw Error(
				'This config is shared or includes another source. Edit it in Configure first: ' +
					t.packagePath
			);
		const text = await optionalText(t.packagePath);
		if (text === null) throw Error('Config missing. Rescan the Library.');
		drafts.set(id, {
			id: JSON.stringify([mode, sourcePath, id]),
			name: pluginId,
			file: t.packageFile,
			text: mode === 'disable' ? changeKey(text, ['enable'], false) : text,
			original: text,
			sourceText: text,
			source: t.packagePath,
			scopes: [],
			remove: mode !== 'disable'
		});
	}
	const result = [...drafts.values()].sort((a, b) => a.id.localeCompare(b.id));
	if (!result.length) throw Error('No linked configs remain for this source. Rescan the Library.');
	if (mode === 'archive' || mode === 'recycle') result[0].removeVersion = sourcePath;
	return result;
}
let busy = false;
export async function packageWorkspace(
	request: WorkspaceRequest,
	signal?: AbortSignal
): Promise<WorkspaceResponse> {
	if (request.action === 'refs') return { choices: await githubChoices(request.repository) };
	if (request.action === 'choose-folder') return { folder: await chooseFolder(request.initial) };
	if (request.action === 'inventory') {
		const snapshot = await loadHoudiniDiscoverySnapshot();
		if (!snapshot) throw Error('Run a Library scan first.');
		return { versions: await inventory(snapshot, await settings(snapshot)) };
	}
	if (busy) throw Error('Another package operation is in progress.');
	busy = true;
	try {
		const current =
			(await loadHoudiniDiscoverySnapshot()) ?? (await scanHoudiniWorkspace({ stage: 'all' }));
		const prefs = await settings(current);
		if (request.action === 'revision') return { revision: await prepareRevision(request, current) };
		if (request.action === 'settings') {
			prefs.root = absolute(request.root);
			prefs.automaticCleanup = request.automaticCleanup === true;
			await writeState('storage.json', prefs);
		}
		const undo = await optionalText(storagePath(undoFile));
		if (request.action === 'settings' || request.action === 'info')
			return {
				info: {
					settings: prefs,
					versions:
						request.action === 'info' && request.light ? [] : await inventory(current, prefs),
					canUndo: !!undo
				},
				discovery: current
			};
		if (request.action === 'undo') {
			if (!undo) throw Error('No saved change to undo.');
			await applyChanges(inverse(JSON.parse(undo)), () => unlink(storagePath(undoFile)));
		} else if (
			request.action === 'review' ||
			request.action === 'apply' ||
			request.action === 'review-source' ||
			request.action === 'apply-source'
		) {
			const live = await scanHoudiniWorkspace({ stage: 'plugins' });
			const fromLibrary = request.action === 'review-source' || request.action === 'apply-source';
			const drafts = fromLibrary ? await sourceDrafts(live, request) : request.drafts;
			const versions = await inventory(live, prefs);
			if (fromLibrary && drafts[0].removeVersion) {
				const checkout = versions.find((v) => key(v.directory) === key(request.sourcePath));
				if (!checkout)
					throw Error(
						'Only managed HPM checkouts can be archived or recycled. Choose Unlink configs to keep the source folder.'
					);
				drafts[0].id += checkout.commit;
			}
			const review = await reviewPackages(
				live,
				drafts,
				versions,
				!fromLibrary && prefs.automaticCleanup
			);
			if (request.action === 'review' || request.action === 'review-source') return { review };
			if (review.digest !== request.digest)
				throw Error('The plan has changed. Review the current files again.');
			for (const { revision } of drafts) {
				if (!revision) continue;
				await download(revision, signal);
				if (!prefs.locations.includes(revision.root)) {
					prefs.locations.push(revision.root);
					await writeState('storage.json', prefs);
				}
			}
			signal?.throwIfAborted();
			const recycle = fromLibrary && request.mode === 'recycle';
			const change: ChangeSet = {
				files: review.files,
				moves: recycle
					? []
					: review.removals.map((from) => ({
							from,
							to: path.join(
								path.dirname(path.dirname(from)),
								'archives',
								randomUUID(),
								path.basename(from)
							)
						}))
			};
			if (change.files.length || change.moves.length) {
				await applyChanges(change, async () => {
					await writeState(undoFile, change);
					if (recycle) {
						try {
							if (review.removals.length !== 1) throw Error('Expected exactly one checkout.');
							await recycleCheckout(review.removals[0]);
						} catch (error) {
							if (undo) await writeState(undoFile, JSON.parse(undo));
							else await unlink(storagePath(undoFile));
							throw Error('Could not recycle this source. ' + (error as Error).message, {
								cause: error
							});
						}
					}
				});
			}
		} else throw Error('Unknown package operation.');
		return {
			discovery: await scanHoudiniWorkspace({ stage: 'all' }),
			message:
				request.action === 'undo'
					? 'Restored previous configs and archived versions.'
					: 'Changes applied. Restart Houdini to use the new configuration.'
		};
	} finally {
		busy = false;
	}
}
