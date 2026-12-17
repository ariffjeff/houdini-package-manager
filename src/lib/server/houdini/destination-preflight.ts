import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
	InstallPluginRequest,
	PluginDestinationEntry,
	PluginDestinationPreflight,
	PluginDestinationPreflightRequest
} from '../../houdini/types.js';

const execFileAsync = promisify(execFile);
const reservedEntryNames = new Set([
	'versions',
	'.hpm-incoming',
	'archives',
	'legacy',
	'.hpm-archives',
	'.hpm-incoming'
]);

export async function preflightPluginDestination(
	request: PluginDestinationPreflightRequest
): Promise<PluginDestinationPreflight> {
	if (
		typeof request.destinationPath !== 'string' ||
		!request.destinationPath.trim() ||
		!path.isAbsolute(request.destinationPath)
	) {
		throw new Error('A valid absolute plugin destination path is required.');
	}
	if (
		typeof request.repositoryUrl !== 'string' ||
		!request.repositoryUrl.trim() ||
		typeof request.packageFile !== 'string' ||
		!safePreflightPackageFile(request.packageFile)
	) {
		throw new Error('A valid repository URL and package filename are required.');
	}

	const destinationPath = path.normalize(request.destinationPath);
	let destinationStats;
	try {
		destinationStats = await stat(destinationPath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return {
				destinationPath,
				fingerprint: createDestinationFingerprint(destinationPath, [], undefined),
				state: 'empty',
				entries: [],
				unsafeEntries: []
			};
		}
		throw error;
	}
	if (!destinationStats.isDirectory()) {
		throw new Error(`Plugin destination exists but is not a folder: ${destinationPath}`);
	}

	const dirEntries = await readdir(destinationPath, { withFileTypes: true });
	const entries: PluginDestinationEntry[] = [];
	const unsafeEntries: string[] = [];
	for (const entry of dirEntries) {
		const entryPath = path.join(destinationPath, entry.name);
		const details = await lstat(entryPath);
		const kind: PluginDestinationEntry['kind'] = details.isSymbolicLink()
			? 'symlink'
			: details.isDirectory()
				? 'directory'
				: details.isFile()
					? 'file'
					: 'other';
		entries.push({
			name: entry.name,
			kind,
			...(details.isFile() ? { size: details.size } : {})
		});
		if (details.isSymbolicLink()) unsafeEntries.push(entry.name);
	}

	const unexpectedEntries = dirEntries.filter(
		(entry) => !reservedEntryNames.has(entry.name.toLowerCase()) && entry.name !== '.git'
	);
	const gitInfo =
		(await inspectDestinationGit(destinationPath, request.repositoryUrl, request.packageFile)) ??
		{};
	const knownGit =
		dirEntries.some((entry) => entry.name === '.git') &&
		!dirEntries.some((entry) => reservedEntryNames.has(entry.name.toLowerCase())) &&
		Boolean(gitInfo.commit) &&
		gitInfo.originMatches === true &&
		gitInfo.dirty === false &&
		gitInfo.manifestMatchesHead === true;

	let state: PluginDestinationPreflight['state'];
	if (knownGit) {
		state = 'known-git';
	} else if (!unexpectedEntries.length) {
		state = 'hpm-managed';
	} else if (looksLikeCollectionRoot(dirEntries)) {
		state = 'collection-root';
	} else {
		state = 'unknown';
	}

	const fingerprint = createDestinationFingerprint(destinationPath, entries, gitInfo);
	const archiveId = `legacy-${new Date()
		.toISOString()
		.replace(/[^0-9]/g, '')
		.slice(0, 14)}-${randomUUID().slice(0, 8)}`;
	const proposedPath =
		state === 'unknown' || state === 'collection-root'
			? path.join(destinationPath, 'archives', archiveId)
			: undefined;

	return {
		destinationPath,
		fingerprint,
		state,
		entries,
		...(gitInfo.origin || gitInfo.commit || gitInfo.dirty !== undefined ? { git: gitInfo } : {}),
		unsafeEntries,
		...(proposedPath ? { archivePlan: { archiveId, proposedPath } } : {})
	};
}

export async function revalidatePluginDestination(
	request: InstallPluginRequest,
	expected: PluginDestinationPreflight,
	resolvedRepositoryUrl?: string,
	resolvedPackageFile?: string
): Promise<PluginDestinationPreflight> {
	if (!request.destinationFingerprint) {
		if (expected.state === 'unknown' || expected.state === 'collection-root') {
			throw new Error('Existing destination contents require an explicit archive decision.');
		}
		return expected;
	}
	const current = await preflightPluginDestination({
		destinationPath: request.destinationPath,
		repositoryUrl:
			resolvedRepositoryUrl ??
			request.repositoryUrl ??
			(await inferRepositoryUrl(request.pluginId)),
		packageFile: resolvedPackageFile ?? request.packageFile ?? 'Package.json'
	});
	if (current.fingerprint !== request.destinationFingerprint) {
		throw new Error(
			'The plugin destination changed after preflight. Review the destination contents again.'
		);
	}
	if (current.fingerprint !== expected.fingerprint) {
		throw new Error('The destination preflight result is stale. Review the destination again.');
	}
	return current;
}

export async function prepareExistingDestinationContents(
	request: InstallPluginRequest,
	preflight: PluginDestinationPreflight
): Promise<{ archivePath?: string; adoptedCommit?: string }> {
	if (preflight.unsafeEntries.length) {
		throw new Error(
			`Cannot safely archive plugin destination contents because of symbolic links or reparse points: ${preflight.unsafeEntries.join(', ')}`
		);
	}

	if (preflight.state === 'collection-root') {
		throw new Error(
			'The selected destination appears to contain multiple plugin payloads. Choose the specific plugin folder.'
		);
	}

	if (preflight.state === 'known-git') {
		if (request.existingContentsAction && request.existingContentsAction !== 'adopt-known-git') {
			throw new Error('A proven Git payload cannot be converted into an unknown archive.');
		}
		return adoptKnownGitPayload(request, preflight);
	}

	if (preflight.state === 'unknown') {
		if (request.existingContentsAction !== 'archive') {
			throw new Error('Existing unknown plugin contents require explicit archive approval.');
		}
		return {
			archivePath: await archiveUnknownDestinationContents(request, preflight)
		};
	}

	return {};
}

async function adoptKnownGitPayload(
	request: InstallPluginRequest,
	preflight: PluginDestinationPreflight
): Promise<{ adoptedCommit?: string }> {
	const commit = preflight.git?.commit;
	if (!commit) throw new Error('The existing Git payload has no resolvable commit.');
	const pluginRoot = path.normalize(request.destinationPath);
	const existingCommit = commit.toLowerCase();
	const selectedCommit = request.resolvedCommit?.trim().toLowerCase();
	const versionsDirectory = path.join(pluginRoot, 'versions');
	await mkdir(versionsDirectory, { recursive: true });

	if (selectedCommit === existingCommit) {
		const payloadPath = path.join(versionsDirectory, existingCommit);
		await mkdir(payloadPath, { recursive: true });
		for (const entry of await readdir(pluginRoot, { withFileTypes: true })) {
			if (reservedEntryNames.has(entry.name.toLowerCase()) || entry.name === '.git') continue;
			await rm(path.join(payloadPath, entry.name), { recursive: true, force: true }).catch(
				() => undefined
			);
			const sourcePath = path.join(pluginRoot, entry.name);
			if (await isDirectory(sourcePath)) {
				await mkdir(path.dirname(path.join(payloadPath, entry.name)), { recursive: true });
			}
			try {
				await rename(sourcePath, path.join(payloadPath, entry.name));
			} catch {
				await rm(sourcePath, { recursive: true, force: true });
			}
		}
		await rm(path.join(pluginRoot, '.git'), { recursive: true, force: true });
		return { adoptedCommit: existingCommit };
	}

	const payloadPath = path.join(versionsDirectory, existingCommit);
	if (await pathExists(payloadPath)) {
		throw new Error(
			`Cannot adopt existing commit ${existingCommit} because that payload folder already exists.`
		);
	}
	const temporaryRoot = path.join(path.dirname(pluginRoot), `.hpm-adopt-${randomUUID()}`);
	await mkdir(temporaryRoot, { recursive: true });
	const moved: string[] = [];
	try {
		for (const entry of await readdir(pluginRoot, { withFileTypes: true })) {
			if (reservedEntryNames.has(entry.name.toLowerCase())) continue;
			const sourcePath = path.join(pluginRoot, entry.name);
			const temporaryPath = path.join(temporaryRoot, entry.name);
			await rename(sourcePath, temporaryPath);
			moved.push(entry.name);
		}
		await mkdir(path.dirname(payloadPath), { recursive: true });
		await rename(temporaryRoot, payloadPath);
	} catch (error) {
		for (const entryName of moved.reverse()) {
			const temporaryPath = path.join(temporaryRoot, entryName);
			const sourcePath = path.join(pluginRoot, entryName);
			if (await pathExists(temporaryPath)) {
				await mkdir(path.dirname(sourcePath), { recursive: true });
				await rename(temporaryPath, sourcePath).catch(() => undefined);
			}
		}
		await rm(temporaryRoot, { recursive: true, force: true });
		throw error;
	}
	return { adoptedCommit: existingCommit };
}

async function archiveUnknownDestinationContents(
	request: InstallPluginRequest,
	preflight: PluginDestinationPreflight
): Promise<string> {
	const pluginRoot = path.normalize(request.destinationPath);
	const archiveId =
		request.archiveId && /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(request.archiveId)
			? request.archiveId
			: (preflight.archivePlan?.archiveId ?? `legacy-${randomUUID()}`);
	const archivePath =
		preflight.archivePlan?.archiveId === archiveId
			? preflight.archivePlan.proposedPath
			: path.join(pluginRoot, 'archives', archiveId);
	await mkdir(archivePath, { recursive: true });

	const entries = await readdir(pluginRoot, { withFileTypes: true });
	const archiveEntries = entries.filter(
		(entry) => !reservedEntryNames.has(entry.name.toLowerCase())
	);
	const manifest = {
		archiveId,
		createdAt: new Date().toISOString(),
		originalRoot: pluginRoot,
		requestedRepository: request.repositoryUrl ?? (await inferRepositoryUrl(request.pluginId)),
		requestedVersion: request.version,
		confidence: 'unknown',
		preflight: {
			fingerprint: preflight.fingerprint,
			state: preflight.state,
			git: preflight.git ?? null
		},
		entries: archiveEntries.map((entry) => entry.name)
	};
	await writeFile(
		path.join(archivePath, '.hpm-archive.json'),
		`${JSON.stringify(manifest, null, 2)}\n`,
		'utf8'
	);

	const moved: string[] = [];
	try {
		for (const entry of archiveEntries) {
			const sourcePath = path.join(pluginRoot, entry.name);
			const archiveEntryPath = path.join(archivePath, entry.name);
			await rename(sourcePath, archiveEntryPath);
			moved.push(entry.name);
		}
	} catch (error) {
		for (const entryName of moved.reverse()) {
			const archiveEntryPath = path.join(archivePath, entryName);
			const sourcePath = path.join(pluginRoot, entryName);
			if (await pathExists(archiveEntryPath)) {
				await mkdir(path.dirname(sourcePath), { recursive: true });
				await rename(archiveEntryPath, sourcePath).catch(() => undefined);
			}
		}
		await rm(archivePath, { recursive: true, force: true });
		throw error;
	}
	return archivePath;
}

async function inspectDestinationGit(
	destinationPath: string,
	repositoryUrl: string,
	packageFile: string
): Promise<PluginDestinationPreflight['git']> {
	try {
		const inside = await runGit(destinationPath, ['rev-parse', '--is-inside-work-tree']);
		if (inside !== 'true') return {};
		const origin = await runGit(destinationPath, ['config', '--get', 'remote.origin.url']);
		const commit = await runGit(destinationPath, ['rev-parse', 'HEAD']);
		const status = await runGit(destinationPath, [
			'status',
			'--porcelain',
			'--untracked-files=normal'
		]);
		let manifestMatchesHead = false;
		try {
			await execFileAsync(
				'git',
				['diff', '--quiet', 'HEAD', '--', packageFile.replaceAll('\\', '/')],
				{ cwd: destinationPath, windowsHide: true, encoding: 'utf8' }
			);
			manifestMatchesHead = true;
		} catch {
			manifestMatchesHead = false;
		}
		return {
			...(origin ? { origin } : {}),
			...(commit ? { commit } : {}),
			dirty: status.length > 0,
			manifestMatchesHead,
			originMatches: Boolean(origin && originsMatch(origin, repositoryUrl))
		};
	} catch {
		return {};
	}
}

async function runGit(cwd: string, args: string[]): Promise<string> {
	try {
		const result = await execFileAsync('git', args, {
			cwd,
			encoding: 'utf8',
			maxBuffer: 1024 * 1024,
			timeout: 120_000,
			windowsHide: true
		});
		return result.stdout.trim();
	} catch {
		return '';
	}
}

function createDestinationFingerprint(
	destinationPath: string,
	entries: PluginDestinationEntry[],
	git: PluginDestinationPreflight['git'] | undefined
): string {
	const hash = createHash('sha256');
	hash.update(path.normalize(destinationPath).toLowerCase());
	hash.update(JSON.stringify(entries));
	hash.update(
		JSON.stringify(
			git
				? {
						origin: git.origin ?? null,
						commit: git.commit ?? null,
						dirty: git.dirty ?? null,
						manifestMatchesHead: git.manifestMatchesHead ?? null,
						originMatches: git.originMatches ?? null
					}
				: {}
		)
	);
	return hash.digest('hex');
}

function looksLikeCollectionRoot(
	entries: Array<{ name: string; isDirectory(): boolean }>
): boolean {
	const directories = entries.filter((entry) => entry.isDirectory()).length;
	const jsonFiles = entries.filter(
		(entry) => !entry.isDirectory() && entry.name.toLowerCase().endsWith('.json')
	).length;
	return directories >= 3 || jsonFiles >= 2;
}

function safePreflightPackageFile(value: string): boolean {
	const normalized = value.replaceAll('\\', '/');
	const segments = normalized.split('/');
	return (
		Boolean(normalized.trim()) &&
		!path.posix.isAbsolute(normalized) &&
		!segments.some((segment) => !segment || segment === '.' || segment === '..') &&
		normalized.toLowerCase().endsWith('.json') &&
		!normalized.includes('\0') &&
		!/[\r\n]/.test(normalized)
	);
}

async function inferRepositoryUrl(pluginId: string | undefined): Promise<string> {
	if (!pluginId) return '';
	if (pluginId.startsWith('github:')) {
		const repository = pluginId.slice('github:'.length);
		return `https://github.com/${repository}`;
	}
	return '';
}

function normalizeRepositoryIdentity(repositoryUrl: string): string {
	const value = repositoryUrl.trim();
	const ssh = /^git@([^:]+):([^/]+)\/(.+?)(?:\.git)?\/?$/i.exec(value);
	if (ssh) {
		return `${ssh[1].toLowerCase()}/${ssh[2].toLowerCase()}/${ssh[3].replace(/\.git$/i, '').toLowerCase()}`;
	}
	try {
		const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
		const segments = url.pathname.split('/').filter(Boolean);
		if (url.hostname && segments.length >= 2) {
			return `${url.hostname.toLowerCase()}/${segments[0].toLowerCase()}/${segments[1].replace(/\.git$/i, '').toLowerCase()}`;
		}
	} catch {}
	return value
		.replace(/\\/g, '/')
		.replace(/\/+$/, '')
		.replace(/\.git$/i, '')
		.toLowerCase();
}

function originsMatch(left: string, right: string): boolean {
	return Boolean(left && normalizeRepositoryIdentity(left) === normalizeRepositoryIdentity(right));
}

async function pathExists(filePath: string): Promise<boolean> {
	try {
		await stat(filePath);
		return true;
	} catch {
		return false;
	}
}

async function isDirectory(filePath: string): Promise<boolean> {
	try {
		return (await stat(filePath)).isDirectory();
	} catch {
		return false;
	}
}
