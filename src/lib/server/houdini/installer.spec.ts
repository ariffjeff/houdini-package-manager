import { EventEmitter } from 'node:events';
import { mkdir, readFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HoudiniDiscoveryResponse } from '../../houdini/types.js';

const childProcessMocks = vi.hoisted(() => ({
	execFile: vi.fn(),
	spawn: vi.fn()
}));

const discoveryMocks = vi.hoisted(() => ({
	discoverHoudiniWorkspace: vi.fn(),
	scanHoudiniWorkspace: vi.fn()
}));

vi.mock('node:child_process', () => ({
	execFile: childProcessMocks.execFile,
	spawn: childProcessMocks.spawn
}));
vi.mock('./discovery.js', () => discoveryMocks);

import {
	expandWindowsShortPaths,
	installHoudiniPlugin,
	runHoudiniPluginAction,
	validateInstallPluginRequest
} from './installer.js';
import { preflightPluginDestination } from './destination-preflight.js';

const temporaryDirectories: string[] = [];

const validInstallRequest = {
	pluginId: 'package:ajtools',
	version: 'v1.0.0',
	installIds: ['install:19.5'],
	destinationPath: path.resolve('plugins', 'AJTools')
};

function mockGitCheckout(
	packageFile: string,
	manifest: Record<string, unknown> | string,
	refs: { commit?: string; manifestBlobSha?: string } = {}
) {
	let clonedRepositoryUrl = '';
	childProcessMocks.execFile.mockImplementation(
		(
			_command: string,
			args: string[],
			_options: object,
			callback: (error: null, result: { stdout: string; stderr: string }) => void
		) => {
			if (args[0] === 'clone') {
				const destination = args.at(-1);
				clonedRepositoryUrl =
					args.find(
						(argument) => typeof argument === 'string' && argument.includes('github.com')
					) ?? '';
				if (destination) {
					mkdirSync(destination, { recursive: true });
					writeFileSync(
						path.join(destination, packageFile),
						typeof manifest === 'string' ? manifest : JSON.stringify(manifest)
					);
				}
			}
			const stdout =
				args[0] === 'rev-parse' && args[1] === 'HEAD'
					? (refs.commit ?? '0000000000000000000000000000000000000000')
					: args[0] === 'rev-parse' && args[1] === `HEAD:${packageFile}`
						? (refs.manifestBlobSha ?? '')
						: args[0] === 'hash-object'
							? (refs.manifestBlobSha ?? '')
							: args[0] === 'config' && args[1] === '--get' && args[2] === 'remote.origin.url'
								? clonedRepositoryUrl
								: '';
			callback(null, { stdout, stderr: '' });
		}
	);
}

afterEach(async () => {
	vi.clearAllMocks();
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((directory) => rm(directory, { recursive: true, force: true }))
	);
});

describe('validateInstallPluginRequest', () => {
	it('requires at least one install id', () => {
		expect(() => validateInstallPluginRequest({ ...validInstallRequest, installIds: [] })).toThrow(
			'At least one Houdini install id is required.'
		);
	});

	it('rejects duplicate install ids', () => {
		expect(() =>
			validateInstallPluginRequest({
				...validInstallRequest,
				installIds: ['install:19.5', 'install:19.5']
			})
		).toThrow('Houdini install ids must be unique.');
	});

	it('requires an absolute destination path', () => {
		expect(() =>
			validateInstallPluginRequest({ ...validInstallRequest, destinationPath: 'plugins/AJTools' })
		).toThrow('An absolute plugin destination path is required.');
	});
});

it('opens an existing discovered source folder', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-source-'));
	temporaryDirectories.push(root);
	const packagePath = path.join(root, 'packages', 'AJTools.json');
	const sourcePath = path.join(root, 'plugins', 'AJTools');
	await mkdir(path.dirname(packagePath), { recursive: true });
	await mkdir(sourcePath, { recursive: true });
	await writeFile(packagePath, '{"path":"C:/missing/AJTools","hpath":"$AJTOOLS"}\n', 'utf8');

	const pluginId = 'package:ajtools';
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [],
		plugins: [{ id: pluginId, name: 'AJTools', sources: [{ path: sourcePath, exists: true }] }],
		targets: []
	} as unknown as HoudiniDiscoveryResponse);
	const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
	child.unref = vi.fn();
	childProcessMocks.spawn.mockImplementation(() => {
		queueMicrotask(() => child.emit('close', 1, null));
		return child;
	});

	const result = await runHoudiniPluginAction({
		action: 'open-source',
		pluginId,
		sourcePath
	});

	expect(result.message).toBe('Opened AJTools source folder.');
	expect(childProcessMocks.spawn).toHaveBeenCalledWith(
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
		process.platform === 'win32'
			? ['/d', '/c', 'start', '', '/b', 'explorer.exe', path.normalize(sourcePath)]
			: [path.normalize(sourcePath)],
		{ stdio: 'ignore', windowsHide: true }
	);
});

it.each([
	{ pluginId: 'package:mops', pluginSlug: 'mops' },
	{ pluginId: 'github:example/houdini-tools', pluginSlug: 'houdini-tools' }
])('opens the HPM plugin folder for $pluginId', async ({ pluginId, pluginSlug }) => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-destination-'));
	temporaryDirectories.push(root);
	const installId = 'install:21.0';
	const userPreferences = path.join(root, 'Documents', 'houdini21.0');
	const pluginDirectory = path.join(root, 'Documents', 'HPM', 'plugins', pluginSlug);
	await mkdir(pluginDirectory, { recursive: true });

	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [{ id: installId, userPreferences }]
	} as unknown as HoudiniDiscoveryResponse);
	const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
	child.unref = vi.fn();
	childProcessMocks.spawn.mockImplementation(() => child);

	const result = await runHoudiniPluginAction({
		action: 'open-hpm-plugin-folder',
		pluginId,
		installId
	});

	expect(result.message).toBe('Opened HPM plugin folder.');
	expect(result.folderExists).toBe(true);
	expect(result.openedPath).toBe(path.normalize(pluginDirectory));
	expect(discoveryMocks.scanHoudiniWorkspace).toHaveBeenCalledWith({
		stage: 'plugins',
		pluginIds: [pluginId]
	});
	expect(childProcessMocks.spawn).toHaveBeenCalledWith(
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
		process.platform === 'win32'
			? ['/d', '/c', 'start', '', '/b', 'explorer.exe', path.normalize(pluginDirectory)]
			: [path.normalize(pluginDirectory)],
		{ stdio: 'ignore', windowsHide: true }
	);
});

it('opens the HPM plugins directory when the selected plugin folder is not created yet', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-new-plugin-destination-'));
	temporaryDirectories.push(root);
	const installId = 'install:21.0';
	const userPreferences = path.join(root, 'Documents', 'houdini21.0');
	const pluginsDirectory = path.join(root, 'Documents', 'HPM', 'plugins');

	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [{ id: installId, userPreferences }]
	} as unknown as HoudiniDiscoveryResponse);
	const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
	child.unref = vi.fn();
	childProcessMocks.spawn.mockImplementation(() => child);

	const result = await runHoudiniPluginAction({
		action: 'open-hpm-plugin-folder',
		pluginId: 'package:ajtools',
		installId
	});

	expect(result.message).toBe('Opened HPM plugins folder.');
	expect(result.folderExists).toBe(false);
	expect(result.openedPath).toBe(path.normalize(pluginsDirectory));
	expect(await stat(pluginsDirectory).then((details) => details.isDirectory())).toBe(true);
	expect(childProcessMocks.spawn).toHaveBeenCalledWith(
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
		process.platform === 'win32'
			? ['/d', '/c', 'start', '', '/b', 'explorer.exe', path.normalize(pluginsDirectory)]
			: [path.normalize(pluginsDirectory)],
		{ stdio: 'ignore', windowsHide: true }
	);
});

it.each([
	{ mode: 'open' as const, expectedMessage: 'Opened plugin installation folder.' },
	{ mode: 'reveal' as const, expectedMessage: 'Revealed plugin installation folder.' }
])('opens the selected install destination in $mode mode', async ({ mode, expectedMessage }) => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-install-destination-'));
	temporaryDirectories.push(root);
	const installId = 'install:21.0';
	const destinationPath = path.join(root, 'plugins', 'custom-plugin');
	await mkdir(destinationPath, { recursive: true });

	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [{ id: installId }]
	} as unknown as HoudiniDiscoveryResponse);
	const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
	child.unref = vi.fn();
	childProcessMocks.spawn.mockImplementation(() => child);

	const result = await runHoudiniPluginAction({
		action: 'open-install-destination',
		pluginId: 'package:custom-plugin',
		installId,
		destinationPath,
		mode
	});

	expect(result.message).toBe(expectedMessage);
	expect(discoveryMocks.scanHoudiniWorkspace).toHaveBeenCalledWith({
		stage: 'plugins',
		pluginIds: ['package:custom-plugin']
	});
	expect(childProcessMocks.spawn).toHaveBeenCalledWith(
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
		process.platform === 'win32'
			? mode === 'reveal'
				? [
						'/d',
						'/c',
						'start',
						'',
						'/b',
						'explorer.exe',
						`/select,${path.normalize(destinationPath)}`
					]
				: ['/d', '/c', 'start', '', '/b', 'explorer.exe', path.normalize(destinationPath)]
			: process.platform === 'darwin'
				? mode === 'reveal'
					? ['-R', path.normalize(destinationPath)]
					: [path.normalize(destinationPath)]
				: [
						mode === 'reveal'
							? path.normalize(path.dirname(destinationPath))
							: path.normalize(destinationPath)
					],
		{ stdio: 'ignore', windowsHide: true }
	);
});

it.each(['open', 'reveal'] as const)(
	'opens the destination parent in open mode when the plugin folder is missing (%s request)',
	async (mode) => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-missing-install-destination-'));
		temporaryDirectories.push(root);
		const installId = 'install:21.0';
		const destinationPath = path.join(root, 'plugins', 'custom-plugin');
		const parentPath = path.dirname(destinationPath);

		discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
			installs: [{ id: installId }]
		} as unknown as HoudiniDiscoveryResponse);
		const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
		child.unref = vi.fn();
		childProcessMocks.spawn.mockImplementation(() => child);

		const result = await runHoudiniPluginAction({
			action: 'open-install-destination',
			pluginId: 'package:custom-plugin',
			installId,
			destinationPath,
			mode
		});

		expect(result.message).toBe('Opened the parent folder for plugin installation.');
		expect((await stat(parentPath)).isDirectory()).toBe(true);
		await expect(stat(destinationPath)).rejects.toMatchObject({ code: 'ENOENT' });
		expect(childProcessMocks.spawn).toHaveBeenCalledWith(
			process.platform === 'win32'
				? 'cmd.exe'
				: process.platform === 'darwin'
					? 'open'
					: 'xdg-open',
			process.platform === 'win32'
				? ['/d', '/c', 'start', '', '/b', 'explorer.exe', path.normalize(parentPath)]
				: [path.normalize(parentPath)],
			{ stdio: 'ignore', windowsHide: true }
		);
	}
);

it('rejects invalid install destinations before opening a folder', async () => {
	await expect(
		runHoudiniPluginAction({
			action: 'open-install-destination',
			pluginId: 'package:custom-plugin',
			installId: 'install:21.0',
			destinationPath: 'relative/path',
			mode: 'open'
		})
	).rejects.toThrow('An absolute plugin destination path is required.');

	expect(discoveryMocks.scanHoudiniWorkspace).not.toHaveBeenCalled();
	expect(childProcessMocks.spawn).not.toHaveBeenCalled();
});

it('rejects HPM folder ids that could escape the derived plugin folder', async () => {
	await expect(
		runHoudiniPluginAction({
			action: 'open-hpm-plugin-folder',
			pluginId: 'package:../outside',
			installId: 'install:21.0'
		})
	).rejects.toThrow('The plugin id cannot be used as an HPM folder name.');

	expect(discoveryMocks.scanHoudiniWorkspace).not.toHaveBeenCalled();
	expect(childProcessMocks.spawn).not.toHaveBeenCalled();
});

it('runs hconfig for the selected install and returns its output', async () => {
	const installId = 'install:19.5';
	const hfs = path.join(os.tmpdir(), 'houdini-19.5');
	const hconfig = path.join(hfs, 'bin', 'hconfig.exe');
	const install = { id: installId, label: 'Houdini 19.5', hfs, hconfig, packageRoots: [] };
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [install]
	} as unknown as HoudiniDiscoveryResponse);
	childProcessMocks.execFile.mockImplementation(
		(
			_command: string,
			_args: string[],
			_options: object,
			callback: (error: null, result: { stdout: string; stderr: string }) => void
		) => {
			callback(null, { stdout: 'HOUDINI_VERSION = 19.5\n', stderr: 'diagnostic\n' });
		}
	);

	const result = await runHoudiniPluginAction({ action: 'run-hconfig', installId });

	expect(result.message).toBe('Ran hconfig for Houdini 19.5.');
	expect(result.output).toBe('HOUDINI_VERSION = 19.5\n\ndiagnostic\n');
	expect(result.rawOutput).toBe(result.output);
	expect(result.expandedOutput).toBe(process.platform === 'win32' ? result.output : undefined);
	expect(childProcessMocks.execFile).toHaveBeenCalledWith(
		hconfig,
		[],
		expect.objectContaining({ cwd: hfs, env: expect.objectContaining({ HFS: hfs }) }),
		expect.any(Function)
	);
});

it('expands existing Windows short path segments without changing unresolved values', async () => {
	const resolvedPaths = new Map([
		[
			'C:/PROGRA~1/SIDEEF~1/HOUDIN~1.368',
			'C:\\Program Files\\Side Effects Software\\Houdini 18.0.368'
		],
		[
			'C:\\PROGRA~1\\Side Effects Software\\Houdini',
			'C:\\Program Files\\Side Effects Software\\Houdini'
		],
		['C:\\Users\\TESTUS~1\\AppData\\Local', 'C:\\Users\\Test User\\AppData\\Local']
	]);
	const output = await expandWindowsShortPaths(
		"HFS := 'C:/PROGRA~1/SIDEEF~1/HOUDIN~1.368'\n" +
			'HFS_ALT := C:\\PROGRA~1\\Side Effects Software\\Houdini\n' +
			'H_PATH := C:\\Users\\TESTUS~1\\AppData\\Local;C:\\missing\\MISSING~1',
		async (value) => {
			const resolved = resolvedPaths.get(value);
			if (!resolved) throw new Error('not found');
			return resolved;
		}
	);

	expect(output).toBe(
		"HFS := 'C:/Program Files/Side Effects Software/Houdini 18.0.368'\n" +
			'HFS_ALT := C:\\Program Files\\Side Effects Software\\Houdini\n' +
			'H_PATH := C:\\Users\\Test User\\AppData\\Local;C:\\missing\\MISSING~1'
	);
});

it('opens the selected install Documents package folder without a package target', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-package-folder-'));
	temporaryDirectories.push(root);
	const preferenceRoot = path.join(root, 'houdini19.5', 'packages');
	const documentsRoot = path.join(root, 'Documents', 'houdini19.5', 'packages');
	await Promise.all([
		mkdir(preferenceRoot, { recursive: true }),
		mkdir(documentsRoot, { recursive: true })
	]);

	const pluginId = 'package:ajtools';
	const installId = 'install:19.5';
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [
			{
				id: installId,
				label: 'Houdini 19.5',
				version: '19.5',
				packageRoots: [
					{ path: preferenceRoot, origin: 'user' },
					{ path: documentsRoot, origin: 'user' }
				]
			}
		],
		plugins: [{ id: pluginId, name: 'AJTools' }],
		targets: [
			{
				pluginId,
				installId,
				status: 'missing',
				artifactVersion: null,
				packageFile: 'AJTools.json',
				packagePath: null,
				origin: null,
				note: 'No package config with this name was found for this Houdini install.'
			}
		]
	} as unknown as HoudiniDiscoveryResponse);
	const child = new EventEmitter();
	childProcessMocks.spawn.mockImplementation(() => {
		queueMicrotask(() => child.emit('close', 0, null));
		return child;
	});

	const result = await runHoudiniPluginAction({
		action: 'open-package-folder',
		pluginId,
		installId
	});

	expect(result.message).toBe('Opened Houdini 19.5 package folder.');
	expect(childProcessMocks.spawn).toHaveBeenCalledWith(
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
		process.platform === 'win32'
			? ['/d', '/c', 'start', '', '/b', 'explorer.exe', path.normalize(documentsRoot)]
			: [path.normalize(documentsRoot)],
		{ stdio: 'ignore', windowsHide: true }
	);
});

it('opens the hconfig containing folder', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-hconfig-folder-'));
	temporaryDirectories.push(root);
	const hconfigPath = path.join(root, 'bin', 'hconfig');
	await mkdir(path.dirname(hconfigPath), { recursive: true });
	await writeFile(hconfigPath, '', 'utf8');

	const installId = 'install:19.5';
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [
			{
				id: installId,
				hfs: root,
				hconfig: hconfigPath,
				userPreferences: root,
				packageDirectory: root,
				packageRoots: []
			}
		]
	} as unknown as HoudiniDiscoveryResponse);
	const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
	child.unref = vi.fn();
	childProcessMocks.spawn.mockImplementation(() => {
		queueMicrotask(() => child.emit('close', 0, null));
		return child;
	});

	const result = await runHoudiniPluginAction({
		action: 'open-path',
		installId,
		path: hconfigPath
	});

	expect(result.message).toBe('Opened bin.');
	expect(childProcessMocks.spawn).toHaveBeenCalledWith(
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
		process.platform === 'win32'
			? ['/d', '/c', 'start', '', '/b', 'explorer.exe', path.normalize(path.dirname(hconfigPath))]
			: [path.normalize(path.dirname(hconfigPath))],
		{ stdio: 'ignore', windowsHide: true }
	);
});

it('opens a package config through the Windows shell association', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-package-config-'));
	temporaryDirectories.push(root);
	const packagePath = path.join(root, 'AJTools.json');
	await writeFile(packagePath, '{"enable":true}\n', 'utf8');

	const pluginId = 'package:ajtools';
	const installId = 'install:19.5';
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [{ id: installId, variables: {} }],
		plugins: [{ id: pluginId, name: 'AJTools' }],
		targets: [{ pluginId, installId, packagePath, packageFile: 'AJTools.json' }]
	} as unknown as HoudiniDiscoveryResponse);
	const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> };
	child.unref = vi.fn();
	childProcessMocks.spawn.mockImplementation(() => {
		queueMicrotask(() => child.emit('close', 1, null));
		return child;
	});

	await runHoudiniPluginAction({ action: 'open-config', pluginId, installId });

	expect(childProcessMocks.spawn).toHaveBeenCalledWith(
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
		process.platform === 'win32'
			? ['/d', '/c', 'start', '', '/b', path.normalize(packagePath)]
			: [path.normalize(packagePath)],
		{ stdio: 'ignore', windowsHide: true }
	);
});

it('loads and updates a package config source without replacing other keys', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-config-edit-'));
	temporaryDirectories.push(root);
	const packagePath = path.join(root, 'AJTools.json');
	await writeFile(
		packagePath,
		'{"path":"C:/legacy/AJTools","hpath":"C:/old/AJTools","enable":false,"custom":true}\n',
		'utf8'
	);

	const pluginId = 'package:ajtools';
	const installId = 'install:19.5';
	const discovery = {
		installs: [{ id: installId, label: 'Houdini 19.5' }],
		plugins: [{ id: pluginId, name: 'AJTools' }],
		targets: [{ pluginId, installId, packagePath, packageFile: 'AJTools.json' }]
	} as unknown as HoudiniDiscoveryResponse;
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue(discovery);

	const loaded = await runHoudiniPluginAction({
		action: 'get-config',
		pluginId,
		installId
	});
	expect(loaded.config).toMatchObject({ hpath: 'C:/old/AJTools', enable: false, custom: true });

	const updated = await runHoudiniPluginAction({
		action: 'update-config',
		pluginId,
		installId,
		hpath: 'C:/new/AJTools'
	});
	expect(updated.message).toBe('Updated AJTools.json.');
	expect(JSON.parse(await readFile(packagePath, 'utf8'))).toEqual({
		hpath: 'C:/new/AJTools',
		enable: false,
		custom: true
	});
});

it('migrates path to hpath and removes the competing HOUDINI_PATH alias', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-legacy-alias-edit-'));
	temporaryDirectories.push(root);
	const packagePath = path.join(root, 'AJTools.json');
	await writeFile(
		packagePath,
		'{"path":"C:/legacy/AJTools","HOUDINI_PATH":"C:/houdini","enable":false}\n',
		'utf8'
	);

	const pluginId = 'package:ajtools';
	const installId = 'install:19.5';
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [{ id: installId, label: 'Houdini 19.5' }],
		plugins: [{ id: pluginId, name: 'AJTools' }],
		targets: [{ pluginId, installId, packagePath, packageFile: 'AJTools.json' }]
	} as unknown as HoudiniDiscoveryResponse);

	await runHoudiniPluginAction({
		action: 'update-config',
		pluginId,
		installId,
		hpath: 'C:/new/AJTools',
		migrateLegacyPath: true
	});

	expect(JSON.parse(await readFile(packagePath, 'utf8'))).toEqual({
		hpath: 'C:/new/AJTools',
		enable: false
	});
});

it('keeps one path alias and removes the duplicate definition', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-alias-edit-'));
	temporaryDirectories.push(root);
	const packagePath = path.join(root, 'AJTools.json');
	await writeFile(
		packagePath,
		'{"hpath":"C:/old/AJTools","env":[{"HOUDINI_PATH":"C:/houdini","OTHER":"C:/other"}]}',
		'utf8'
	);

	const pluginId = 'package:ajtools';
	const installId = 'install:19.5';
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [{ id: installId, label: 'Houdini 19.5' }],
		plugins: [{ id: pluginId, name: 'AJTools' }],
		targets: [{ pluginId, installId, packagePath, packageFile: 'AJTools.json' }]
	} as unknown as HoudiniDiscoveryResponse);

	await runHoudiniPluginAction({
		action: 'update-config',
		pluginId,
		installId,
		hpath: 'C:/new/AJTools',
		keepPathAlias: 'hpath'
	});
	expect(JSON.parse(await readFile(packagePath, 'utf8'))).toEqual({
		hpath: 'C:/new/AJTools',
		env: [{ OTHER: 'C:/other' }]
	});

	await writeFile(
		packagePath,
		'{"hpath":"C:/old/AJTools","env":[{"HOUDINI_PATH":"C:/houdini","OTHER":"C:/other"}]}',
		'utf8'
	);
	await runHoudiniPluginAction({
		action: 'update-config',
		pluginId,
		installId,
		keepPathAlias: 'HOUDINI_PATH'
	});
	expect(JSON.parse(await readFile(packagePath, 'utf8'))).toEqual({
		env: [{ HOUDINI_PATH: 'C:/houdini', OTHER: 'C:/other' }]
	});
});

it('replaces references when migrating to the other path alias', async () => {
	const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-alias-replace-'));
	temporaryDirectories.push(root);
	const packagePath = path.join(root, 'AJTools.json');
	await writeFile(
		packagePath,
		'{"hpath":"C:/old/AJTools","env":[{"HOUDINI_PATH":"C:/houdini","SOURCE":"$hpath","PREFIX":"$hpath_extra"}],"nested":{"SOURCE":"$hpath/bin"}}',
		'utf8'
	);

	const pluginId = 'package:ajtools';
	const installId = 'install:19.5';
	discoveryMocks.scanHoudiniWorkspace.mockResolvedValue({
		installs: [{ id: installId, label: 'Houdini 19.5' }],
		plugins: [{ id: pluginId, name: 'AJTools' }],
		targets: [{ pluginId, installId, packagePath, packageFile: 'AJTools.json' }]
	} as unknown as HoudiniDiscoveryResponse);

	await runHoudiniPluginAction({
		action: 'update-config',
		pluginId,
		installId,
		replacePathAlias: 'HOUDINI_PATH'
	});

	expect(JSON.parse(await readFile(packagePath, 'utf8'))).toEqual({
		env: [
			{
				HOUDINI_PATH: 'C:/houdini',
				SOURCE: '$HOUDINI_PATH',
				PREFIX: '$hpath_extra'
			}
		],
		nested: { SOURCE: '$HOUDINI_PATH/bin' }
	});
});

describe('Houdini plugin actions', () => {
	it('installs selected Houdini targets at an explicit destination', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-install-'));
		temporaryDirectories.push(root);
		const packageDirectories = [
			path.join(root, 'Documents', 'houdini19.5', 'packages'),
			path.join(root, 'Documents', 'houdini20.0', 'packages'),
			path.join(root, 'Documents', 'houdini21.0', 'packages')
		];
		const preferenceDirectories = [
			path.join(root, 'houdini19.5', 'packages'),
			path.join(root, 'houdini20.0', 'packages'),
			path.join(root, 'houdini21.0', 'packages')
		];
		await Promise.all(
			[...packageDirectories, ...preferenceDirectories].map((directory) =>
				mkdir(directory, { recursive: true })
			)
		);
		await writeFile(
			path.join(packageDirectories[0], 'AJTools.json'),
			JSON.stringify({ version: '2.0.0' }),
			'utf8'
		);

		const installs = ['19.5', '20.0', '21.0'].map((version, index) => ({
			id: `install:${version}`,
			label: `Houdini ${version}`,
			version,
			packageDirectory: packageDirectories[index],
			packageRoots: [
				{ path: preferenceDirectories[index], origin: 'user' as const },
				{ path: packageDirectories[index], origin: 'user' as const }
			]
		}));
		const pluginId = 'package:ajtools';
		const repositoryUrl = 'https://github.com/example/AJTools';
		const destinationPath = path.join(root, 'custom', 'AJTools');
		const discovery = {
			installs,
			plugins: [
				{
					id: pluginId,
					name: 'AJTools',
					packageFile: 'AJTools.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout('AJTools.json', {
			hpath: '$AJTOOLS',
			version: '2.0.0',
			enable: false,
			custom: { repository: true }
		});

		const result = await installHoudiniPlugin({
			pluginId,
			version: 'v1.0.0',
			installIds: [installs[0].id, installs[2].id],
			destinationPath
		});

		const payloadPath = path.join(destinationPath, 'versions', '0000000-v1.0.0');
		expect(result.message).toContain('AJTools v1.0.0 installed');
		expect(result.resolvedCommit).toBe('0000000000000000000000000000000000000000');
		expect(result.resolvedPath).toBe(path.normalize(payloadPath));
		const cloneCall = childProcessMocks.execFile.mock.calls.find(
			(call) => call[0] === 'git' && call[1]?.[0] === 'clone'
		);
		expect(cloneCall?.[1]?.slice(0, 4)).toEqual([
			'clone',
			'--no-checkout',
			'--no-recurse-submodules',
			repositoryUrl
		]);
		expect(cloneCall?.[1]?.[4]).toContain(
			path.normalize(path.join(path.dirname(destinationPath), '.hpm-incoming'))
		);

		for (const index of [0, 2]) {
			const packageValue = JSON.parse(
				await readFile(path.join(packageDirectories[index], 'AJTools.json'), 'utf8')
			) as Record<string, unknown>;
			expect(packageValue).toMatchObject({
				hpath: path.normalize(payloadPath),
				version: '2.0.0',
				enable: false,
				custom: { repository: true },
				hpm: {
					managed: true,
					repository: repositoryUrl,
					version: 'v1.0.0'
				}
			});
			expect(packageValue.path).toBeUndefined();
		}
		await expect(
			readFile(path.join(packageDirectories[1], 'AJTools.json'), 'utf8')
		).rejects.toThrow();
	});

	it('keeps one plugin destination isolated across two target versions', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-two-versions-'));
		temporaryDirectories.push(root);
		const firstPackageDirectory = path.join(root, 'Documents', 'houdini20.0', 'packages');
		const secondPackageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		await Promise.all([
			mkdir(firstPackageDirectory, { recursive: true }),
			mkdir(secondPackageDirectory, { recursive: true })
		]);
		const firstInstallId = 'install:20.0';
		const secondInstallId = 'install:21.0';
		const destinationPath = path.join(root, 'custom', 'MOPS');
		const repositoryUrl = 'https://github.com/toadstorm/MOPS';
		const discovery = {
			installs: [
				{
					id: firstInstallId,
					label: 'Houdini 20.0',
					version: '20.0',
					packageDirectory: firstPackageDirectory,
					packageRoots: [{ path: firstPackageDirectory, origin: 'user' as const }]
				},
				{
					id: secondInstallId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory: secondPackageDirectory,
					packageRoots: [{ path: secondPackageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:mops',
					name: 'MOPS',
					packageFile: 'MOPS.json',
					repositoryUrl,
					availableVersions: ['v1.0.0', 'v2.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace.mockResolvedValue(discovery);

		const firstCommit = '1111111111111111111111111111111111111111';
		mockGitCheckout(
			'MOPS.json',
			{ hpath: '$MOPS', version: '1.0.0' },
			{
				commit: firstCommit
			}
		);
		await installHoudiniPlugin({
			pluginId: 'package:mops',
			version: 'v1.0.0',
			installIds: [firstInstallId],
			destinationPath
		});

		const secondCommit = '2222222222222222222222222222222222222222';
		mockGitCheckout(
			'MOPS.json',
			{ hpath: '$MOPS', version: '2.0.0' },
			{
				commit: secondCommit
			}
		);
		await installHoudiniPlugin({
			pluginId: 'package:mops',
			version: 'v2.0.0',
			installIds: [secondInstallId],
			destinationPath
		});

		const firstPayload = path.join(
			destinationPath,
			'versions',
			`${firstCommit.slice(0, 7)}-v1.0.0`
		);
		const secondPayload = path.join(
			destinationPath,
			'versions',
			`${secondCommit.slice(0, 7)}-v2.0.0`
		);
		const firstConfig = JSON.parse(
			await readFile(path.join(firstPackageDirectory, 'MOPS.json'), 'utf8')
		) as Record<string, unknown>;
		const secondConfig = JSON.parse(
			await readFile(path.join(secondPackageDirectory, 'MOPS.json'), 'utf8')
		) as Record<string, unknown>;
		expect(firstConfig.hpath).toBe(path.normalize(firstPayload));
		expect(secondConfig.hpath).toBe(path.normalize(secondPayload));
		expect((firstConfig.hpm as Record<string, unknown>).resolvedCommit).toBe(firstCommit);
		expect((secondConfig.hpm as Record<string, unknown>).resolvedCommit).toBe(secondCommit);
		expect(firstPayload).not.toBe(secondPayload);
	});

	it('archives unknown existing destination contents before installing the selected version', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-existing-root-'));
		temporaryDirectories.push(root);
		const destinationPath = path.join(root, 'custom', 'AJTools');
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		await mkdir(destinationPath, { recursive: true });
		await mkdir(packageDirectory, { recursive: true });
		await writeFile(path.join(destinationPath, 'old-plugin.txt'), 'existing payload', 'utf8');

		const installId = 'install:21.0';
		const repositoryUrl = 'https://github.com/example/AJTools';
		const discovery = {
			installs: [
				{
					id: installId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:ajtools',
					name: 'AJTools',
					packageFile: 'AJTools.json',
					repositoryUrl,
					availableVersions: ['v2.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout('AJTools.json', { hpath: '$AJTOOLS', version: '2.0.0' });

		const preflight = await preflightPluginDestination({
			destinationPath,
			repositoryUrl,
			packageFile: 'AJTools.json'
		});
		expect(preflight.state).toBe('unknown');

		const result = await installHoudiniPlugin({
			pluginId: 'package:ajtools',
			version: 'v2.0.0',
			installIds: [installId],
			destinationPath,
			existingContentsAction: 'archive',
			destinationFingerprint: preflight.fingerprint,
			archiveId: 'legacy-existing'
		});

		expect(result.archivePath).toBe(path.join(destinationPath, 'archives', 'legacy-existing'));
		expect(await readFile(path.join(result.archivePath!, 'old-plugin.txt'), 'utf8')).toBe(
			'existing payload'
		);
		const packageValue = JSON.parse(
			await readFile(path.join(packageDirectory, 'AJTools.json'), 'utf8')
		) as Record<string, unknown>;
		expect(packageValue.hpath).toBe(result.resolvedPath);
	});

	it('reinstalls by cloning again when the installed destination has been deleted', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-reinstall-deleted-destination-'));
		temporaryDirectories.push(root);
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		const destinationPath = path.join(root, 'custom', 'AJTools');
		await mkdir(packageDirectory, { recursive: true });
		await mkdir(destinationPath, { recursive: true });
		await writeFile(path.join(destinationPath, 'old-file.txt'), 'previous install', 'utf8');
		await rm(destinationPath, { recursive: true, force: true });

		const installId = 'install:21.0';
		const repositoryUrl = 'https://github.com/example/AJTools';
		const discovery = {
			installs: [
				{
					id: installId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:ajtools',
					name: 'AJTools',
					packageFile: 'AJTools.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout('AJTools.json', { hpath: '$AJTOOLS' });

		await installHoudiniPlugin({
			pluginId: 'package:ajtools',
			packageFile: 'AJTools.json',
			version: 'v1.0.0',
			installIds: [installId],
			destinationPath
		});

		const payloadPath = path.join(destinationPath, 'versions', '0000000-v1.0.0');
		const cloneCall = childProcessMocks.execFile.mock.calls.find(
			(call) => call[0] === 'git' && call[1]?.[0] === 'clone'
		);
		expect(cloneCall?.[1]?.[4]).toContain(
			path.normalize(path.join(path.dirname(destinationPath), '.hpm-incoming'))
		);
		expect(await readFile(path.join(payloadPath, 'AJTools.json'), 'utf8')).toBe(
			'{"hpath":"$AJTOOLS"}'
		);
		expect(
			JSON.parse(await readFile(path.join(packageDirectory, 'AJTools.json'), 'utf8'))
		).toMatchObject({ hpath: path.normalize(payloadPath) });
	});

	it('installs a corrected manifest when the repository source is invalid', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-corrected-manifest-'));
		temporaryDirectories.push(root);
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		const destinationPath = path.join(root, 'custom', 'AJTools');
		await mkdir(packageDirectory, { recursive: true });
		const installId = 'install:21.0';
		const repositoryUrl = 'https://github.com/example/AJTools';
		const discovery = {
			installs: [
				{
					id: installId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:ajtools',
					name: 'AJTools',
					packageFile: 'AJTools.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout('AJTools.json', '{"hpath":');

		await installHoudiniPlugin({
			pluginId: 'package:ajtools',
			version: 'v1.0.0',
			installIds: [installId],
			destinationPath,
			correctedConfigText: JSON.stringify({ path: '$AJTOOLS', enable: false, custom: true })
		});

		expect(
			JSON.parse(await readFile(path.join(packageDirectory, 'AJTools.json'), 'utf8'))
		).toMatchObject({
			path: '$AJTOOLS',
			enable: false,
			custom: true,
			hpm: {
				managed: true,
				repository: repositoryUrl,
				version: 'v1.0.0',
				contentSource: 'corrected',
				derived: true,
				blobVerified: false,
				verified: false
			}
		});
	});

	it('writes the generated live config without changing variables or formatting', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-generated-manifest-'));
		temporaryDirectories.push(root);
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		const destinationPath = path.join(root, 'custom', 'AJTools');
		await mkdir(packageDirectory, { recursive: true });
		const installId = 'install:21.0';
		const repositoryUrl = 'https://github.com/example/AJTools';
		const discovery = {
			installs: [
				{
					id: installId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:ajtools',
					name: 'AJTools',
					packageFile: 'AJTools.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout('AJTools.json', '{"hpath":', {
			commit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
			manifestBlobSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
		});
		const generatedConfigText =
			'{\r\n' +
			'    "hpath": "$AJTOOLS",\r\n' +
			'\r\n' +
			'    "enable": false,\r\n' +
			'    "hpm": {\r\n' +
			'        "managed": true,\r\n' +
			'        "repository": "https://github.com/example/AJTools",\r\n' +
			'        "version": "v1.0.0"\r\n' +
			'    }\r\n' +
			'}\r\n';

		await installHoudiniPlugin({
			pluginId: 'package:ajtools',
			version: 'v1.0.0',
			installIds: [installId],
			destinationPath,
			includeHpmMetadata: true,
			generatedConfigText
		});

		const installedValue = JSON.parse(
			await readFile(path.join(packageDirectory, 'AJTools.json'), 'utf8')
		) as { hpm: Record<string, unknown> };
		expect(installedValue.hpm).toMatchObject({
			managed: true,
			repository: 'https://github.com/example/AJTools',
			version: 'v1.0.0',
			commit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
			contentSource: 'generated',
			derived: true,
			blobVerified: false,
			verified: false
		});
	});

	it('rejects an invalid repository manifest before writing installed package files', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-invalid-manifest-'));
		temporaryDirectories.push(root);
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		const packagePath = path.join(packageDirectory, 'AJTools.json');
		const destinationPath = path.join(root, 'custom', 'AJTools');
		await mkdir(packageDirectory, { recursive: true });
		await writeFile(packagePath, '{"enable":true}\n', 'utf8');
		const installId = 'install:21.0';
		const repositoryUrl = 'https://github.com/example/AJTools';
		const discovery = {
			installs: [
				{
					id: installId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:ajtools',
					name: 'AJTools',
					packageFile: 'AJTools.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace.mockResolvedValueOnce(discovery);
		mockGitCheckout('AJTools.json', '{"hpath":');

		await expect(
			installHoudiniPlugin({
				pluginId: 'package:ajtools',
				version: 'v1.0.0',
				installIds: [installId],
				destinationPath
			})
		).rejects.toThrow('Cannot install AJTools: Package manifest is not valid JSON');
		expect(await readFile(packagePath, 'utf8')).toBe('{"enable":true}\n');
	});

	it('installs catalog plugins without stale pinned provenance', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-curated-install-'));
		temporaryDirectories.push(root);
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		const destinationPath = path.join(root, 'custom', 'MOPS');
		await mkdir(packageDirectory, { recursive: true });
		const installId = 'install:21.0';
		const repositoryUrl = 'https://github.com/toadstorm/MOPS';
		const pinnedCommit = 'c99890df1b007229ee46e08bd61a346da2702600';
		const manifestBlobSha = 'ba2c6514d0762330300394ab87b6b8f69bd9766d';
		const discovery = {
			installs: [
				{
					id: installId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:mops',
					name: 'MOPS',
					packageFile: 'MOPS.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout(
			'MOPS.json',
			{ hpath: '$MOPS', custom: { repository: true } },
			{ commit: pinnedCommit, manifestBlobSha }
		);

		const result = await installHoudiniPlugin({
			pluginId: 'package:mops',
			version: 'v1.0.0',
			installIds: [installId],
			destinationPath
		});

		const packageValue = JSON.parse(
			await readFile(path.join(packageDirectory, 'MOPS.json'), 'utf8')
		) as { hpm: Record<string, unknown> };
		expect(packageValue.hpm).toMatchObject({
			version: 'v1.0.0',
			commit: pinnedCommit,
			manifestBlobSha
		});
		expect(result.message).toContain('MOPS v1.0.0');
	});

	it('allows advertised catalog tags without stale provenance', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-curated-tag-install-'));
		temporaryDirectories.push(root);
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		const destinationPath = path.join(root, 'custom', 'MOPS');
		await mkdir(packageDirectory, { recursive: true });
		const repositoryUrl = 'https://github.com/toadstorm/MOPS';
		const differentCommit = '1111111111111111111111111111111111111111';
		const differentManifest = '2222222222222222222222222222222222222222';
		const discovery = {
			installs: [
				{
					id: 'install:21.0',
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: 'package:mops',
					name: 'MOPS',
					packageFile: 'MOPS.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout(
			'MOPS.json',
			{ hpath: '$MOPS', custom: { repository: true } },
			{ commit: differentCommit, manifestBlobSha: differentManifest }
		);

		const result = await installHoudiniPlugin({
			pluginId: 'package:mops',
			version: 'v1.0.0',
			installIds: ['install:21.0'],
			destinationPath
		});
		expect(result.message).toContain('MOPS v1.0.0');
	});

	it('rejects plugin-id installs for unavailable curated versions', async () => {
		const repositoryUrl = 'https://github.com/toadstorm/MOPS';
		const discovery = {
			installs: [],
			plugins: [
				{
					id: 'package:mops',
					name: 'MOPS',
					packageFile: 'MOPS.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: []
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace.mockResolvedValue(discovery);

		await expect(
			installHoudiniPlugin({
				pluginId: 'package:mops',
				version: 'v9.9.9',
				installIds: ['install:21.0'],
				destinationPath: path.resolve('plugins', 'MOPS')
			})
		).rejects.toThrow('v9.9.9 is not an available Git version for MOPS.');
		expect(childProcessMocks.execFile).not.toHaveBeenCalled();
	});

	it('updates only the selected minor-version package config without a Git scan', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-action-'));
		temporaryDirectories.push(root);
		const houdini19Package = path.join(
			root,
			'Documents',
			'houdini19.5',
			'packages',
			'AJTools.json'
		);
		const houdini20Package = path.join(
			root,
			'Documents',
			'houdini20.0',
			'packages',
			'AJTools.json'
		);
		await Promise.all([
			mkdir(path.dirname(houdini19Package), { recursive: true }),
			mkdir(path.dirname(houdini20Package), { recursive: true })
		]);
		await Promise.all([
			writeFile(houdini19Package, '{"path":"C:/plugins/AJTools","enable":true}\n', 'utf8'),
			writeFile(houdini20Package, '{"path":"C:/plugins/AJTools","enable":true}\n', 'utf8')
		]);

		const pluginId = 'package:ajtools';
		const houdini19InstallId = 'install:19.5';
		const houdini20InstallId = 'install:20.0';
		const discovery = {
			plugins: [
				{
					id: pluginId,
					name: 'AJTools',
					packageFile: 'AJTools.json'
				}
			],
			targets: [
				{
					pluginId,
					installId: houdini19InstallId,
					packagePath: houdini19Package,
					packageFile: 'AJTools.json'
				},
				{
					pluginId,
					installId: houdini20InstallId,
					packagePath: houdini20Package,
					packageFile: 'AJTools.json'
				}
			]
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.scanHoudiniWorkspace.mockResolvedValue(discovery);
		discoveryMocks.discoverHoudiniWorkspace.mockRejectedValue(
			new Error('Plugin actions must not run the full discovery scan.')
		);

		const result = await runHoudiniPluginAction({
			action: 'set-enabled',
			pluginId,
			installId: houdini20InstallId,
			enabled: false
		});

		expect(result.message).toContain('disabled for the selected Houdini install');
		expect(discoveryMocks.discoverHoudiniWorkspace).not.toHaveBeenCalled();
		expect(discoveryMocks.scanHoudiniWorkspace).toHaveBeenNthCalledWith(1, {
			stage: 'plugins',
			pluginIds: [pluginId]
		});
		expect(discoveryMocks.scanHoudiniWorkspace).toHaveBeenNthCalledWith(2, {
			stage: 'plugins',
			pluginIds: [pluginId]
		});
		expect(JSON.parse(await readFile(houdini19Package, 'utf8')).enable).toBe(true);
		expect(JSON.parse(await readFile(houdini20Package, 'utf8')).enable).toBe(false);
	});

	it('copies selected package configs from multiple sources to one destination', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-migration-'));
		temporaryDirectories.push(root);
		const packageDirectories = ['20.0', '21.0', '21.5'].map((version) =>
			path.join(root, 'Documents', `houdini${version}`, 'packages')
		);
		await Promise.all(packageDirectories.map((directory) => mkdir(directory, { recursive: true })));
		const sourcePackage = path.join(packageDirectories[0], 'MOPS.json');
		await writeFile(
			sourcePackage,
			'{"hpath":"C:/plugins/MOPS","enable":false,"custom":{"keep":true}}\n',
			'utf8'
		);

		const sourceInstallId = 'install:20.0';
		const destinationInstallId = 'install:21.0';
		const pluginId = 'package:mops';
		const installs = ['20.0', '21.0', '21.5'].map((version, index) => ({
			id: `install:${version}`,
			label: `Houdini ${version}`,
			version,
			packageDirectory: packageDirectories[index],
			packageRoots: [{ path: packageDirectories[index], origin: 'user' as const }]
		}));
		const discovery = {
			installs,
			plugins: [{ id: pluginId, name: 'MOPS', packageFile: 'MOPS.json' }],
			targets: [
				{
					pluginId,
					installId: sourceInstallId,
					packagePath: sourcePackage,
					packageFile: 'MOPS.json'
				}
			]
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.scanHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);

		const result = await runHoudiniPluginAction({
			action: 'migrate-configs',
			destinationInstallId,
			sources: [{ pluginId, sourceInstallId }]
		});

		expect(result.message).toBe('Copied 1 plugin config to Houdini 21.0.');
		expect(
			JSON.parse(await readFile(path.join(packageDirectories[1], 'MOPS.json'), 'utf8'))
		).toEqual({
			hpath: 'C:/plugins/MOPS',
			enable: false,
			custom: { keep: true }
		});
		expect(discoveryMocks.scanHoudiniWorkspace).toHaveBeenNthCalledWith(1, {
			stage: 'plugins',
			pluginIds: [pluginId]
		});
		expect(discoveryMocks.scanHoudiniWorkspace).toHaveBeenNthCalledWith(2, {
			stage: 'plugins',
			pluginIds: [pluginId]
		});
	});

	it('moves one package config to multiple destinations and removes the source only after copies succeed', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-move-'));
		temporaryDirectories.push(root);
		const packageDirectories = ['20.0', '21.0', '21.5'].map((version) =>
			path.join(root, 'Documents', `houdini${version}`, 'packages')
		);
		await Promise.all(packageDirectories.map((directory) => mkdir(directory, { recursive: true })));
		const sourcePackage = path.join(packageDirectories[0], 'MOPS.json');
		await writeFile(sourcePackage, '{"hpath":"C:/plugins/MOPS","enable":true}\n', 'utf8');

		const sourceInstallId = 'install:20.0';
		const destinationInstallIds = ['install:21.0', 'install:21.5'];
		const pluginId = 'package:mops';
		const installs = ['20.0', '21.0', '21.5'].map((version, index) => ({
			id: `install:${version}`,
			label: `Houdini ${version}`,
			version,
			packageDirectory: packageDirectories[index],
			packageRoots: [{ path: packageDirectories[index], origin: 'user' as const }]
		}));
		const discovery = {
			installs,
			plugins: [{ id: pluginId, name: 'MOPS', packageFile: 'MOPS.json' }],
			targets: [
				{
					pluginId,
					installId: sourceInstallId,
					packagePath: sourcePackage,
					packageFile: 'MOPS.json'
				}
			]
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.scanHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);

		const result = await runHoudiniPluginAction({
			action: 'migrate-configs',
			sources: [
				{
					pluginId,
					sourceInstallId,
					mode: 'move',
					destinationInstallIds
				}
			]
		});

		expect(result.message).toBe('Moved 1 plugin config to the selected Houdini installs.');
		await expect(stat(sourcePackage)).rejects.toThrow();
		for (const destinationDirectory of packageDirectories.slice(1)) {
			expect(
				JSON.parse(await readFile(path.join(destinationDirectory, 'MOPS.json'), 'utf8'))
			).toEqual({
				hpath: 'C:/plugins/MOPS',
				enable: true
			});
		}
	});

	it('updates an existing HOUDINI_PATH alias instead of adding hpath', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'hpm-plugin-install-alias-'));
		temporaryDirectories.push(root);
		const packageDirectory = path.join(root, 'Documents', 'houdini21.0', 'packages');
		const packagePath = path.join(packageDirectory, 'AJTools.json');
		const destinationPath = path.join(root, 'custom', 'AJTools');
		await mkdir(packageDirectory, { recursive: true });
		await writeFile(
			packagePath,
			'{"HOUDINI_PATH":"C:/old/AJTools","enable":true,"custom":true}\n',
			'utf8'
		);

		const pluginId = 'package:ajtools';
		const installId = 'install:21.0';
		const repositoryUrl = 'https://github.com/example/AJTools';
		const discovery = {
			installs: [
				{
					id: installId,
					label: 'Houdini 21.0',
					version: '21.0',
					packageDirectory,
					packageRoots: [{ path: packageDirectory, origin: 'user' as const }]
				}
			],
			plugins: [
				{
					id: pluginId,
					name: 'AJTools',
					packageFile: 'AJTools.json',
					repositoryUrl,
					availableVersions: ['v1.0.0']
				}
			],
			targets: [{ pluginId, installId, packagePath, packageFile: 'AJTools.json' }]
		} as unknown as HoudiniDiscoveryResponse;
		discoveryMocks.discoverHoudiniWorkspace
			.mockResolvedValueOnce(discovery)
			.mockResolvedValueOnce(discovery);
		mockGitCheckout('AJTools.json', {
			HOUDINI_PATH: 'C:/source/AJTools',
			enable: true,
			custom: true
		});

		await installHoudiniPlugin({
			pluginId,
			version: 'v1.0.0',
			installIds: [installId],
			destinationPath
		});

		const payloadPath = path.join(destinationPath, 'versions', '0000000-v1.0.0');
		expect(JSON.parse(await readFile(packagePath, 'utf8'))).toMatchObject({
			enable: true,
			custom: true,
			env: [{ HOUDINI_PATH: path.normalize(payloadPath) }],
			hpm: {
				managed: true,
				repository: repositoryUrl,
				version: 'v1.0.0',
				resolvedCommit: '0000000000000000000000000000000000000000',
				resolvedPath: path.normalize(payloadPath)
			}
		});
	});
});
