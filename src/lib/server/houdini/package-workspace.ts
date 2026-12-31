import { githubChoices } from '../plugin-discovery/github.js';
import { chooseFolder } from './choose-folder.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, lstat, rename, writeFile, unlink } from 'node:fs/promises';
import type { FileChange, WorkspaceRequest, WorkspaceResponse } from '../../houdini/workspace.js';
import { scanHoudiniWorkspace, loadHoudiniDiscoverySnapshot } from './discovery.js';
import {
	absolute,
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
		} else if (request.action === 'review' || request.action === 'apply') {
			const live = await scanHoudiniWorkspace({ stage: 'plugins' });
			const review = await reviewPackages(
				live,
				request.drafts,
				await inventory(live, prefs),
				prefs.automaticCleanup,
				request.allowInvalidText === true
			);
			if (request.action === 'review') return { review };
			if (review.digest !== request.digest)
				throw Error('The plan has changed. Review the current files again.');
			for (const { revision } of request.drafts) {
				if (!revision) continue;
				await download(revision, signal);
				if (!prefs.locations.includes(revision.root)) {
					prefs.locations.push(revision.root);
					await writeState('storage.json', prefs);
				}
			}
			signal?.throwIfAborted();
			const change: ChangeSet = {
				files: review.files,
				moves: review.removals.map((from) => ({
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
				await applyChanges(change, () => writeState(undoFile, change));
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
