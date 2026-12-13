import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	developerPackagePath,
	safeDeveloperPackageFile,
	writePackageConfigText
} from './plugin-actions';

const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true }))
	);
});

describe('writePackageConfigText', () => {
	it('validates the object root and preserves manual formatting', async () => {
		const directory = await mkdtemp(path.join(os.tmpdir(), 'hpm-package-action-'));
		temporaryDirectories.push(directory);
		const packagePath = path.join(directory, 'package.json');
		const configText = '{\r\n  "enable": true\r\n}\r\n\r\n';

		await writePackageConfigText(packagePath, configText);

		expect(await readFile(packagePath, 'utf8')).toBe('{\r\n  "enable": true\r\n}\n');
	});

	it.each(['{', '[]', ''])('rejects invalid manual config text: %s', async (configText) => {
		const directory = await mkdtemp(path.join(os.tmpdir(), 'hpm-package-action-'));
		temporaryDirectories.push(directory);
		const packagePath = path.join(directory, 'package.json');

		await expect(writePackageConfigText(packagePath, configText)).rejects.toThrow();
	});
});

describe('developer package config safety', () => {
	it('accepts one JSON basename and resolves it inside the package root', () => {
		const root = path.resolve('C:/Users/test/Documents/houdini21.0/packages');

		expect(safeDeveloperPackageFile('MyPlugin.json')).toBe('MyPlugin.json');
		expect(developerPackagePath(root, 'MyPlugin.json')).toBe(path.resolve(root, 'MyPlugin.json'));
	});

	it.each([
		'',
		'../MyPlugin.json',
		'subdir/MyPlugin.json',
		'subdir\\MyPlugin.json',
		'C:\\Plugins\\MyPlugin.json',
		'My*Plugin.json',
		'MyPlugin.txt'
	])('rejects unsafe developer package filenames: %s', (packageFile) => {
		expect(() => safeDeveloperPackageFile(packageFile)).toThrow('package manifest filename');
	});
});
