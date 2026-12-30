import { execFile } from 'node:child_process';
import { lstat, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import type { InstallProgress } from '../../houdini/types.js';

const execFileAsync = promisify(execFile);
const commandTimeout = 120_000;
const gitAnsiEscapeSequence = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

function githubGitEnvironment(): NodeJS.ProcessEnv | undefined {
	const token = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
	if (!token) return undefined;
	return {
		...process.env,
		GIT_CONFIG_COUNT: '1',
		GIT_CONFIG_KEY_0: 'http.extraheader',
		GIT_CONFIG_VALUE_0: `AUTHORIZATION: bearer ${token}`
	};
}

export type InstalledProvenance = {
	commit: string;
	manifestBlobSha: string;
	verifiedCommit: boolean;
	verifiedManifest: boolean;
	verified: boolean;
	approvedCommit?: string;
	approvedManifestBlobSha?: string;
	hasCuratedProvenance: boolean;
};

type GitProgressCallback = (progress: InstallProgress) => void;

export async function ensureGitCheckout(
	repositoryUrl: string,
	version: string,
	destination: string,
	signal?: AbortSignal,
	pinnedCommit?: string,
	manifestBlobSha?: string,
	packageFile?: string,
	onProgress?: GitProgressCallback
): Promise<InstalledProvenance> {
	throwIfAborted(signal);
	let destinationExists = await isDirectory(destination);
	if (destinationExists) {
		if (await runGit(destination, ['rev-parse', '--is-inside-work-tree'])) {
			const origin = await runGit(destination, ['config', '--get', 'remote.origin.url']);
			if (!origin) throw new Error('Destination Git checkout has no origin remote.');
			if (!originsMatch(origin, repositoryUrl)) {
				throw Error(
					'The existing checkout belongs to another repository. Choose a different destination.'
				);
			} else if (packageFile) {
				await assertManifestWorktreeExact(destination, packageFile);
			}
		}
		if (destinationExists && (await runGit(destination, ['rev-parse', '--is-inside-work-tree']))) {
			await runGitRequired(
				destination,
				['fetch', ...(onProgress ? ['--progress'] : []), '--tags', '--prune', 'origin'],
				signal,
				onProgress
			);
		} else if (destinationExists && (await hasEntries(destination))) {
			throw new Error(`Managed plugin directory is not a Git checkout: ${destination}`);
		} else if (destinationExists) {
			await rm(destination, { recursive: true, force: true });
			destinationExists = false;
		}
	}

	if (!destinationExists) {
		throwIfAborted(signal);
		await mkdir(path.dirname(destination), { recursive: true });
		try {
			await runGitRequired(
				undefined,
				[
					'clone',
					...(onProgress ? ['--progress'] : []),
					'--no-checkout',
					'--no-recurse-submodules',
					repositoryUrl,
					destination
				],
				signal,
				onProgress
			);
		} catch (error) {
			if (signal?.aborted) {
				await rm(destination, { recursive: true, force: true });
			}
			throw error;
		}
	}
	if (await runGit(destination, ['rev-parse', '--is-inside-work-tree'])) {
		const origin = await runGit(destination, ['config', '--get', 'remote.origin.url']);
		if (!originsMatch(origin, repositoryUrl)) {
			throw new Error(`Destination Git origin does not match ${repositoryUrl}.`);
		}
	}

	onProgress?.({ stage: 'checking-out', message: 'Checking out the selected version…' });
	await runGitRequired(
		destination,
		['checkout', ...(onProgress ? ['--progress'] : []), '--detach', version],
		signal,
		onProgress
	);
	onProgress?.({ stage: 'installing', message: 'Writing package configuration…' });
	const checkedOutCommit = await runGitRequired(destination, ['rev-parse', 'HEAD'], signal);

	const manifestCommitPath = 'HEAD:' + packageFile?.replaceAll('\\', '/');
	const checkedOutManifest = packageFile
		? await runGitRequired(destination, ['rev-parse', manifestCommitPath], signal)
		: '';
	const verifiedCommit = Boolean(pinnedCommit && commitsMatch(checkedOutCommit, pinnedCommit));
	const verifiedManifest = Boolean(
		manifestBlobSha && checkedOutManifest.toLowerCase() === manifestBlobSha.toLowerCase()
	);
	const hasCuratedProvenance = Boolean(pinnedCommit || manifestBlobSha);
	if (packageFile) await assertManifestWorktreeExact(destination, packageFile);
	if (pinnedCommit && !verifiedCommit) {
		throw new Error(
			`Checked out commit ${checkedOutCommit} does not match curated commit ${pinnedCommit}.`
		);
	}
	if (manifestBlobSha && !verifiedManifest) {
		throw new Error(`Checked out manifest blob does not match curated provenance.`);
	}
	return {
		commit: checkedOutCommit,
		manifestBlobSha: checkedOutManifest,
		verifiedCommit,
		verifiedManifest,
		verified: hasCuratedProvenance && verifiedCommit && verifiedManifest,
		...(pinnedCommit ? { approvedCommit: pinnedCommit } : {}),
		...(manifestBlobSha ? { approvedManifestBlobSha: manifestBlobSha } : {}),
		hasCuratedProvenance
	};
}

export function versionPayloadRoot(pluginRoot: string): string {
	return path.join(path.normalize(pluginRoot), 'versions');
}

export function sanitizeVersionFolderTag(version: string): string {
	const trimmed = version.trim();
	if (!trimmed) return '';
	if (/^[0-9a-f]{7,64}$/i.test(trimmed)) return '';
	if (/^(main|master)$/i.test(trimmed)) return '';
	if (/^.+-\d+-g[0-9a-f]+(?:-dirty)?$/i.test(trimmed)) return '';
	return trimmed
		.replace(/[^a-z0-9_.+-]+/gi, '-')
		.replace(/^[.-]+|[.-]+$/g, '')
		.replace(/-{2,}/g, '-')
		.slice(0, 80);
}

export function versionPayloadDestination(
	pluginRoot: string,
	commit: string,
	version?: string
): string {
	const normalizedCommit = commit.trim().toLowerCase();
	if (!/^[0-9a-f]{7,64}$/i.test(normalizedCommit)) {
		throw new Error(`Cannot use resolved Git commit ${commit || '(empty)'} as a payload folder.`);
	}
	const shortCommit = normalizedCommit.slice(0, 7);
	const sanitizedTag = version ? sanitizeVersionFolderTag(version) : '';
	const folderName = sanitizedTag ? `${shortCommit}-${sanitizedTag}` : shortCommit;
	return path.join(versionPayloadRoot(pluginRoot), folderName);
}

const payloadCheckoutLocks = new Map<string, Promise<void>>();

export async function ensureVersionedGitCheckout(
	repositoryUrl: string,
	version: string,
	pluginRoot: string,
	signal?: AbortSignal,
	pinnedCommit?: string,
	manifestBlobSha?: string,
	packageFile?: string,
	onProgress?: GitProgressCallback,
	folderLabel = version
): Promise<InstalledProvenance & { payloadPath: string; pluginRoot: string }> {
	throwIfAborted(signal);
	const normalizedPluginRoot = path.normalize(pluginRoot);
	const incomingRoot = path.join(path.dirname(normalizedPluginRoot), '.hpm-incoming');
	const incomingPath = path.join(incomingRoot, randomUUID());
	await mkdir(incomingRoot, { recursive: true });

	try {
		const staging = await ensureGitCheckout(
			repositoryUrl,
			version,
			incomingPath,
			signal,
			pinnedCommit,
			manifestBlobSha,
			packageFile,
			onProgress
		);
		if (!/^[0-9a-f]{7,64}$/i.test(staging.commit)) {
			throw new Error(`Cannot determine the resolved commit for ${version}.`);
		}

		const payloadPath = versionPayloadDestination(
			normalizedPluginRoot,
			staging.commit,
			folderLabel
		);
		const payload = await withPayloadCheckoutLock(payloadPath, async () => {
			if (await isDirectory(payloadPath)) {
				await rm(incomingPath, { recursive: true, force: true });
				return ensureGitCheckout(
					repositoryUrl,
					staging.commit,
					payloadPath,
					signal,
					pinnedCommit,
					manifestBlobSha,
					packageFile,
					onProgress
				);
			}

			await mkdir(path.dirname(payloadPath), { recursive: true });
			try {
				await rename(incomingPath, payloadPath);
			} catch (error) {
				if (!(await isDirectory(payloadPath))) throw error;
				await rm(incomingPath, { recursive: true, force: true });
				return ensureGitCheckout(
					repositoryUrl,
					staging.commit,
					payloadPath,
					signal,
					pinnedCommit,
					manifestBlobSha,
					packageFile,
					onProgress
				);
			}
			return staging;
		});

		return {
			...payload,
			payloadPath,
			pluginRoot: normalizedPluginRoot
		};
	} catch (error) {
		await rm(incomingPath, { recursive: true, force: true });
		throw error;
	}
}

async function withPayloadCheckoutLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
	const normalizedKey = path.normalize(key).toLowerCase();
	const previous = payloadCheckoutLocks.get(normalizedKey);
	let release!: () => void;
	const current = new Promise<void>((resolve) => {
		release = resolve;
	});
	payloadCheckoutLocks.set(normalizedKey, current);

	if (previous) await previous;
	try {
		return await operation();
	} finally {
		release();
		if (payloadCheckoutLocks.get(normalizedKey) === current) {
			payloadCheckoutLocks.delete(normalizedKey);
		}
	}
}

async function runGit(cwd: string | undefined, args: string[]): Promise<string> {
	try {
		const result = await execFileAsync('git', args, {
			cwd,
			encoding: 'utf8',
			maxBuffer: 1024 * 1024,
			timeout: commandTimeout,
			windowsHide: true,
			env: githubGitEnvironment()
		});
		return result.stdout.trim();
	} catch {
		return '';
	}
}

async function runGitRequired(
	cwd: string | undefined,
	args: string[],
	signal?: AbortSignal,
	onProgress?: GitProgressCallback
): Promise<string> {
	if (onProgress) return runGitWithProgress(cwd, args, signal, onProgress);

	try {
		const result = await execFileAsync('git', args, {
			cwd,
			encoding: 'utf8',
			maxBuffer: 1024 * 1024,
			timeout: commandTimeout,
			windowsHide: true,
			env: githubGitEnvironment(),
			signal
		});
		return result.stdout.trim();
	} catch (error) {
		const commandError = error as Error & { stderr?: string };
		throw new Error(commandError.stderr?.trim() || commandError.message, { cause: error });
	}
}

function runGitWithProgress(
	cwd: string | undefined,
	args: string[],
	signal: AbortSignal | undefined,
	onProgress: GitProgressCallback
): Promise<string> {
	return new Promise((resolve, reject) => {
		let stderrBuffer = '';
		let progressBuffer = '';
		const child = execFile(
			'git',
			args,
			{
				cwd,
				encoding: 'utf8',
				maxBuffer: 1024 * 1024,
				timeout: commandTimeout,
				windowsHide: true,
				env: githubGitEnvironment(),
				signal
			},
			(error, result) => {
				if (progressBuffer) {
					const progress = parseGitProgressLine(progressBuffer);
					if (progress) onProgress(progress);
				}
				if (error) {
					const commandError = error as Error & { stderr?: string };
					reject(
						new Error(commandError.stderr?.trim() || stderrBuffer.trim() || commandError.message, {
							cause: error
						})
					);
					return;
				}
				resolve(result.trim());
			}
		);
		child.stderr?.on('data', (chunk: Buffer | string) => {
			const text = String(chunk);
			stderrBuffer = `${stderrBuffer}${text}`.slice(-1024 * 1024);
			progressBuffer += text;
			const lines = progressBuffer.split(/[\r\n]+/);
			progressBuffer = lines.pop() ?? '';
			for (const line of lines) {
				const progress = parseGitProgressLine(line);
				if (progress) onProgress(progress);
			}
		});
	});
}

export function parseGitProgressLine(line: string): InstallProgress | null {
	const cleanLine = line.replace(gitAnsiEscapeSequence, '').trim();
	const match = /^(Receiving objects|Resolving deltas|Updating files):\s*(\d+)%(?=\s|$)(.*)$/i.exec(
		cleanLine
	);
	if (!match) return null;

	const label = match[1].toLowerCase();
	const stage =
		label === 'receiving objects'
			? 'downloading'
			: label === 'resolving deltas'
				? 'resolving'
				: 'checking-out';
	return {
		stage,
		percentage: Math.min(100, Math.max(0, Number(match[2]))),
		message: cleanLine.replace(/\s+/g, ' ')
	};
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new DOMException('Plugin installation was cancelled.', 'AbortError');
	}
}

function commitsMatch(left: string, right: string): boolean {
	const normalizedLeft = left.trim().toLowerCase();
	const normalizedRight = right.trim().toLowerCase();
	return Boolean(
		normalizedLeft &&
		normalizedRight &&
		(normalizedLeft === normalizedRight ||
			(normalizedRight.length < normalizedLeft.length &&
				normalizedLeft.startsWith(normalizedRight)) ||
			(normalizedLeft.length < normalizedRight.length &&
				normalizedRight.startsWith(normalizedLeft)))
	);
}

async function hasEntries(directory: string): Promise<boolean> {
	try {
		return (await readdir(directory)).length > 0;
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

function normalizeRepositoryIdentity(repositoryUrl: string): string {
	const value = repositoryUrl.trim();
	if (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\')) {
		return path
			.normalize(value)
			.replace(/\\/g, '/')
			.replace(/\/+$/, '')
			.replace(/\.git$/i, '')
			.toLowerCase();
	}
	const ssh = /^git@([^:]+):([^/]+)\/(.+?)(?:\.git)?\/?$/i.exec(value);
	if (ssh)
		return `${ssh[1].toLowerCase()}/${ssh[2].toLowerCase()}/${ssh[3].replace(/\.git$/i, '').toLowerCase()}`;
	try {
		const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
		const segments = url.pathname.split('/').filter(Boolean);
		if (url.hostname && segments.length >= 2) {
			return `${url.hostname.toLowerCase()}/${segments[0].toLowerCase()}/${segments[1].replace(/\.git$/i, '').toLowerCase()}`;
		}
	} catch {
		/* A local Git remote can be a filesystem path. */
	}
	return value
		.replace(/\\/g, '/')
		.replace(/\/+$/, '')
		.replace(/\.git$/i, '')
		.toLowerCase();
}

function originsMatch(left: string, right: string): boolean {
	return Boolean(left && normalizeRepositoryIdentity(left) === normalizeRepositoryIdentity(right));
}

async function assertManifestWorktreeExact(
	destination: string,
	packageFile: string
): Promise<void> {
	const manifestPath = path.join(destination, ...packageFile.replaceAll('\\', '/').split('/'));
	let details;
	try {
		details = await lstat(manifestPath);
	} catch {
		throw new Error(`Installed package manifest is missing: ${packageFile}`);
	}
	if (details.isSymbolicLink()) {
		throw new Error(`Installed package manifest must not be a symbolic link: ${packageFile}`);
	}
	if (!details.isFile()) {
		throw new Error(`Installed package manifest is not a regular file: ${packageFile}`);
	}

	const commitBlob = await runGit(destination, [
		'rev-parse',
		`HEAD:${packageFile.replaceAll('\\', '/')}`
	]);
	if (commitBlob) {
		try {
			await runGitRequired(destination, [
				'diff',
				'--quiet',
				'HEAD',
				'--',
				packageFile.replaceAll('\\', '/')
			]);
		} catch {
			throw new Error(`Worktree package manifest differs from HEAD: ${packageFile}`);
		}
	}
}
