import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type { InstallPluginRequest } from '../../houdini/types.js';
import {
	prepareExistingDestinationContents,
	preflightPluginDestination,
	revalidatePluginDestination
} from './destination-preflight.js';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((directory) => rm(directory, { recursive: true, force: true }))
	);
});

async function git(cwd: string, args: string[]): Promise<string> {
	const result = await execFileAsync('git', args, {
		cwd,
		encoding: 'utf8',
		windowsHide: true
	});
	return result.stdout.trim();
}

async function createGitPayload(
	root: string,
	name: string,
	repositoryUrl?: string
): Promise<{ destination: string; commit: string }> {
	const destination = path.join(root, name);
	await mkdir(destination, { recursive: true });
	await git(destination, ['init', '-b', 'main']);
	await git(destination, ['config', 'user.email', 'hpm-test@example.invalid']);
	await git(destination, ['config', 'user.name', 'HPM Test']);
	await writeFile(path.join(destination, 'Package.json'), '{"hpath":"$TEST"}\n', 'utf8');
	await git(destination, ['add', 'Package.json']);
	await git(destination, ['commit', '-m', 'test']);
	if (repositoryUrl) {
		await git(destination, ['remote', 'add', 'origin', repositoryUrl]);
	}
	return {
		destination,
		commit: await git(destination, ['rev-parse', 'HEAD'])
	};
}

describe('plugin destination preflight', () => {
	it('classifies a missing destination as empty', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-empty-'));
		temporaryDirectories.push(root);
		const destination = path.join(root, 'missing-plugin');

		const result = await preflightPluginDestination({
			destinationPath: destination,
			repositoryUrl: 'https://github.com/example/plugin',
			packageFile: 'Package.json'
		});

		expect(result.state).toBe('empty');
		expect(result.exists).toBe(false);
		expect(result.entries).toEqual([]);
		expect(result.unsafeEntries).toEqual([]);
	});

	it('classifies unknown files and archives them without deleting entries', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-unknown-'));
		temporaryDirectories.push(root);
		const destination = path.join(root, 'plugin');
		await mkdir(path.join(destination, 'bin'), { recursive: true });
		await writeFile(path.join(destination, 'bin', 'plugin.py'), 'existing', 'utf8');

		const preflight = await preflightPluginDestination({
			destinationPath: destination,
			repositoryUrl: 'https://github.com/example/plugin',
			packageFile: 'Package.json'
		});
		expect(preflight.exists).toBe(true);
		expect(preflight.state).toBe('unknown');
		expect(preflight.archivePlan).toBeDefined();

		const request: InstallPluginRequest = {
			repositoryUrl: 'https://github.com/example/plugin',
			packageFile: 'Package.json',
			version: 'v2.0.0',
			installIds: ['install:21.0'],
			destinationPath: destination,
			existingContentsAction: 'archive',
			destinationFingerprint: preflight.fingerprint,
			archiveId: 'legacy-test'
		};
		const result = await prepareExistingDestinationContents(request, preflight);
		expect(result.archivePath).toBe(path.join(destination, 'archives', 'legacy-test'));
		expect(await readFile(path.join(result.archivePath!, 'bin', 'plugin.py'), 'utf8')).toBe(
			'existing'
		);
		expect(await readFile(path.join(result.archivePath!, '.hpm-archive.json'), 'utf8')).toContain(
			'"confidence": "unknown"'
		);
	});

	it('classifies a clean matching Git worktree as known-git', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-git-'));
		temporaryDirectories.push(root);
		const repositoryUrl = path.join(root, 'remote-plugin.git');
		const payload = await createGitPayload(root, 'plugin', repositoryUrl);

		const preflight = await preflightPluginDestination({
			destinationPath: payload.destination,
			repositoryUrl,
			packageFile: 'Package.json'
		});

		expect(preflight.state).toBe('known-git');
		expect(preflight.git).toMatchObject({
			commit: payload.commit,
			dirty: false,
			manifestMatchesHead: true,
			originMatches: true
		});
	});

	it('adopts a clean matching Git payload as a commit-addressed folder', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-adopt-'));
		temporaryDirectories.push(root);
		const repositoryUrl = path.join(root, 'remote-plugin.git');
		const payload = await createGitPayload(root, 'plugin', repositoryUrl);
		const preflight = await preflightPluginDestination({
			destinationPath: payload.destination,
			repositoryUrl,
			packageFile: 'Package.json'
		});
		const request: InstallPluginRequest = {
			repositoryUrl,
			packageFile: 'Package.json',
			version: 'v1.0.0',
			resolvedCommit: payload.commit,
			installIds: ['install:21.0'],
			destinationPath: payload.destination,
			existingContentsAction: 'adopt-known-git',
			destinationFingerprint: preflight.fingerprint
		};

		const result = await prepareExistingDestinationContents(request, preflight);

		expect(result.adoptedCommit).toBe(payload.commit);
		expect(
			await readFile(
				path.join(
					payload.destination,
					'versions',
					`${payload.commit.slice(0, 7)}-v1.0.0`,
					'Package.json'
				),
				'utf8'
			)
		).toBe('{"hpath":"$TEST"}\n');
	});

	it('classifies dirty Git payloads as unknown', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-dirty-'));
		temporaryDirectories.push(root);
		const repositoryUrl = path.join(root, 'remote-plugin.git');
		const payload = await createGitPayload(root, 'plugin', repositoryUrl);
		await writeFile(path.join(payload.destination, 'Package.json'), '{"dirty":true}\n', 'utf8');

		const preflight = await preflightPluginDestination({
			destinationPath: payload.destination,
			repositoryUrl,
			packageFile: 'Package.json'
		});

		expect(preflight.state).toBe('unknown');
		expect(preflight.git?.dirty).toBe(true);
	});

	it('rejects stale destination fingerprints', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-stale-'));
		temporaryDirectories.push(root);
		const destination = path.join(root, 'plugin');
		await mkdir(destination, { recursive: true });
		const repositoryUrl = 'https://github.com/example/plugin';
		const preflight = await preflightPluginDestination({
			destinationPath: destination,
			repositoryUrl,
			packageFile: 'Package.json'
		});
		await writeFile(path.join(destination, 'new.txt'), 'changed', 'utf8');
		const request: InstallPluginRequest = {
			repositoryUrl,
			packageFile: 'Package.json',
			version: 'v1.0.0',
			installIds: ['install:21.0'],
			destinationPath: destination,
			destinationFingerprint: preflight.fingerprint
		};

		await expect(
			revalidatePluginDestination(request, preflight, repositoryUrl, 'Package.json')
		).rejects.toThrow('destination changed');
	});

	it.runIf(process.platform !== 'win32')(
		'blocks symlink contents in unknown destinations',
		async () => {
			const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-symlink-'));
			temporaryDirectories.push(root);
			const destination = path.join(root, 'plugin');
			await mkdir(destination, { recursive: true });
			const target = path.join(root, 'outside.txt');
			await writeFile(target, 'outside', 'utf8');
			await symlink(target, path.join(destination, 'linked.txt'));
			const preflight = await preflightPluginDestination({
				destinationPath: destination,
				repositoryUrl: 'https://github.com/example/plugin',
				packageFile: 'Package.json'
			});

			expect(preflight.unsafeEntries).toContain('linked.txt');
			await expect(
				prepareExistingDestinationContents(
					{
						repositoryUrl: 'https://github.com/example/plugin',
						packageFile: 'Package.json',
						version: 'v1.0.0',
						installIds: ['install:21.0'],
						destinationPath: destination,
						existingContentsAction: 'archive',
						destinationFingerprint: preflight.fingerprint
					},
					preflight
				)
			).rejects.toThrow('symbolic links');
			await unlink(path.join(destination, 'linked.txt'));
		}
	);

	it.runIf(process.platform !== 'win32')(
		'offers archive handling for a folder with several existing subfolders',
		async () => {
			const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-preflight-root-'));
			temporaryDirectories.push(root);
			const destination = path.join(root, 'plugins');
			await Promise.all([
				mkdir(path.join(destination, 'one'), { recursive: true }),
				mkdir(path.join(destination, 'two'), { recursive: true }),
				mkdir(path.join(destination, 'three'), { recursive: true })
			]);
			const preflight = await preflightPluginDestination({
				destinationPath: destination,
				repositoryUrl: 'https://github.com/example/plugin',
				packageFile: 'Package.json'
			});
			expect(preflight.state).toBe('unknown');
			expect(preflight.archivePlan).toBeDefined();
		}
	);
});
