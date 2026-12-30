import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
	ensureGitCheckout,
	ensureVersionedGitCheckout,
	parseGitProgressLine,
	sanitizeVersionFolderTag,
	versionPayloadDestination
} from './git-checkout.js';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((directory) => rm(directory, { recursive: true, force: true }))
	);
});

async function git(cwd: string | undefined, args: string[]): Promise<string> {
	const result = await execFileAsync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
	return result.stdout.trim();
}

async function createRepository(
	root: string,
	name: string
): Promise<{ repository: string; commit: string }> {
	const repository = path.join(root, name);
	await mkdir(repository, { recursive: true });
	await git(repository, ['init', '-b', 'main']);
	await git(repository, ['config', 'user.email', 'hpm-test@example.invalid']);
	await git(repository, ['config', 'user.name', 'HPM Test']);
	await writeFile(path.join(repository, 'Package.json'), '{"hpath":"$TEST"}\n', 'utf8');
	await git(repository, ['add', 'Package.json']);
	await git(repository, ['commit', '-m', 'test']);
	await git(repository, ['tag', 'v1.0.0']);
	return { repository, commit: await git(repository, ['rev-parse', 'HEAD']) };
}

describe('version payload folder names', () => {
	it('puts the short commit first and appends a sanitized tag', () => {
		expect(sanitizeVersionFolderTag('v1.12')).toBe('v1.12');
		expect(sanitizeVersionFolderTag('release / 1.12')).toBe('release-1.12');
		expect(sanitizeVersionFolderTag('1a2b3c4d5e')).toBe('');
		expect(sanitizeVersionFolderTag('main')).toBe('');
		expect(versionPayloadDestination('/plugins/MOPS', '1a2b3c4d5e6789', 'v1.12')).toBe(
			path.join('/plugins/MOPS', 'versions', '1a2b3c4-v1.12')
		);
	});
});

describe('parseGitProgressLine', () => {
	it('parses Git object transfer progress', () => {
		expect(
			parseGitProgressLine('Receiving objects:  47% (47/100), 12.50 MiB | 2.40 MiB/s')
		).toEqual({
			stage: 'downloading',
			percentage: 47,
			message: 'Receiving objects: 47% (47/100), 12.50 MiB | 2.40 MiB/s'
		});
	});

	describe('ensureGitCheckout provenance', () => {
		it('allows an uncurated newer version without plugin-wide pinning', async () => {
			const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-new-version-'));
			temporaryDirectories.push(root);
			const source = await createRepository(root, 'source');
			await git(source.repository, ['tag', 'v1.12']);
			const destination = path.join(root, 'destination');

			const provenance = await ensureGitCheckout(
				source.repository,
				'v1.12',
				destination,
				undefined,
				undefined,
				undefined,
				'Package.json'
			);

			expect(provenance.hasCuratedProvenance).toBe(false);
		});

		it('rejects mismatched provenance for the selected version', async () => {
			const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-curated-tag-'));
			temporaryDirectories.push(root);
			const source = await createRepository(root, 'source');
			const destination = path.join(root, 'destination');

			await expect(
				ensureGitCheckout(
					source.repository,
					'v1.0.0',
					destination,
					undefined,
					'1111111111111111111111111111111111111111',
					undefined,
					'Package.json',
					undefined
				)
			).rejects.toThrow('does not match');
		});

		it('refuses to delete a destination whose origin is different', async () => {
			const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-origin-'));
			temporaryDirectories.push(root);
			const sourceA = await createRepository(root, 'source-a');
			const sourceB = await createRepository(root, 'source-b');
			await writeFile(path.join(sourceB.repository, 'origin.txt'), 'different origin\n', 'utf8');
			await git(sourceB.repository, ['add', 'origin.txt']);
			await git(sourceB.repository, ['commit', '-m', 'origin b']);
			const destination = path.join(root, 'destination');

			await ensureGitCheckout(
				sourceA.repository,
				'v1.0.0',
				destination,
				undefined,
				undefined,
				undefined,
				'Package.json'
			);
			await expect(
				ensureGitCheckout(
					sourceB.repository,
					'main',
					destination,
					undefined,
					undefined,
					undefined,
					'Package.json'
				)
			).rejects.toThrow(/another repository/);

			expect(await git(destination, ['config', '--get', 'remote.origin.url'])).toBe(
				sourceA.repository
			);
			expect(await git(destination, ['rev-parse', 'HEAD'])).toBe(
				await git(sourceA.repository, ['rev-parse', 'HEAD'])
			);
		});

		it('rejects a modified worktree package manifest', async () => {
			const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-modified-manifest-'));
			temporaryDirectories.push(root);
			const source = await createRepository(root, 'source');
			const destination = path.join(root, 'destination');
			await ensureGitCheckout(
				source.repository,
				'v1.0.0',
				destination,
				undefined,
				undefined,
				undefined,
				'Package.json'
			);

			await writeFile(path.join(destination, 'Package.json'), '{"hpath":"$MODIFIED"}\n', 'utf8');
			await expect(
				ensureGitCheckout(
					source.repository,
					'v1.0.0',
					destination,
					undefined,
					undefined,
					undefined,
					'Package.json'
				)
			).rejects.toThrow('differs from HEAD');
		});

		it.runIf(process.platform !== 'win32')(
			'rejects a symbolic-link worktree package manifest',
			async () => {
				const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-symlink-manifest-'));
				temporaryDirectories.push(root);
				const source = await createRepository(root, 'source');
				const destination = path.join(root, 'destination');
				await ensureGitCheckout(
					source.repository,
					'v1.0.0',
					destination,
					undefined,
					undefined,
					undefined,
					'Package.json'
				);

				const manifest = path.join(destination, 'Package.json');
				await unlink(manifest);
				await symlink(path.join(source.repository, 'Package.json'), manifest);
				await expect(
					ensureGitCheckout(
						source.repository,
						'v1.0.0',
						destination,
						undefined,
						undefined,
						undefined,
						'Package.json'
					)
				).rejects.toThrow('symbolic link');
			}
		);
	});

	it('keeps sibling payload checkouts for separate versions', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-versioned-payloads-'));
		temporaryDirectories.push(root);
		const source = await createRepository(root, 'source');
		await writeFile(
			path.join(source.repository, 'Package.json'),
			'{"hpath":"$TEST","version":"2"}\n',
			'utf8'
		);
		await git(source.repository, ['add', 'Package.json']);
		await git(source.repository, ['commit', '-m', 'second version']);
		await git(source.repository, ['tag', 'v2.0.0']);
		const commitTwo = await git(source.repository, ['rev-parse', 'HEAD']);
		const pluginRoot = path.join(root, 'plugin');

		const first = await ensureVersionedGitCheckout(
			source.repository,
			'v1.0.0',
			pluginRoot,
			undefined,
			undefined,
			undefined,
			'Package.json'
		);
		const second = await ensureVersionedGitCheckout(
			source.repository,
			'v2.0.0',
			pluginRoot,
			undefined,
			undefined,
			undefined,
			'Package.json'
		);

		expect(first.commit).not.toBe(commitTwo);
		expect(first.payloadPath).toBe(versionPayloadDestination(pluginRoot, first.commit, 'v1.0.0'));
		expect(second.commit).toBe(commitTwo);
		expect(second.payloadPath).toBe(versionPayloadDestination(pluginRoot, second.commit, 'v2.0.0'));
		expect(await stat(first.payloadPath).then((details) => details.isDirectory())).toBe(true);
		expect(await stat(second.payloadPath).then((details) => details.isDirectory())).toBe(true);
		expect(await readFile(path.join(second.payloadPath, 'Package.json'), 'utf8')).toContain(
			'"version":"2"'
		);
	});

	it('maps resolving and checkout progress to their own stages', () => {
		expect(parseGitProgressLine('Resolving deltas: 100% (12/12)')).toMatchObject({
			stage: 'resolving',
			percentage: 100
		});
		expect(parseGitProgressLine('Updating files:  25% (1/4)')).toMatchObject({
			stage: 'checking-out',
			percentage: 25
		});
	});

	it('ignores Git diagnostics that do not contain a progress percentage', () => {
		expect(parseGitProgressLine('remote: Enumerating objects: 100, done.')).toBeNull();
	});
});
