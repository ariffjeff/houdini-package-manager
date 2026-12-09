import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { InstallProgress } from '../../houdini/types.js';

const execFileAsync = promisify(execFile);
const commandTimeout = 120_000;
const gitAnsiEscapeSequence = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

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
	const destinationExists = await isDirectory(destination);
	if (destinationExists) {
		if (await runGit(destination, ['rev-parse', '--is-inside-work-tree'])) {
			await runGitRequired(
				destination,
				['fetch', ...(onProgress ? ['--progress'] : []), '--tags', '--prune', 'origin'],
				signal,
				onProgress
			);
		} else if (await hasEntries(destination)) {
			throw new Error(`Managed plugin directory is not a Git checkout: ${destination}`);
		} else {
			await rm(destination, { recursive: true, force: true });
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

	onProgress?.({ stage: 'checking-out', message: 'Checking out the selected version…' });
	await runGitRequired(
		destination,
		['checkout', ...(onProgress ? ['--progress'] : []), '--detach', version],
		signal,
		onProgress
	);
	onProgress?.({ stage: 'installing', message: 'Writing package configuration…' });
	const checkedOutCommit = await runGitRequired(destination, ['rev-parse', 'HEAD'], signal);
	if (!packageFile) throw new Error('The installed plugin package file is required.');
	const manifestCommitPath = `HEAD:${packageFile.replaceAll('\\', '/')}`;
	const checkedOutManifest = await runGitRequired(
		destination,
		['rev-parse', manifestCommitPath],
		signal
	);
	const verifiedCommit = Boolean(
		pinnedCommit && checkedOutCommit.toLowerCase() === pinnedCommit.toLowerCase()
	);
	const verifiedManifest = Boolean(
		manifestBlobSha && checkedOutManifest.toLowerCase() === manifestBlobSha.toLowerCase()
	);
	const hasCuratedProvenance = Boolean(pinnedCommit || manifestBlobSha);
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

async function runGit(cwd: string | undefined, args: string[]): Promise<string> {
	try {
		const result = await execFileAsync('git', args, {
			cwd,
			encoding: 'utf8',
			maxBuffer: 1024 * 1024,
			timeout: commandTimeout,
			windowsHide: true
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
