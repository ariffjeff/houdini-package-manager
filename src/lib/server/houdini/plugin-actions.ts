import { spawn } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
	findMissingPackagePaths,
	loadHoudiniDiscoverySnapshot,
	recordPackageToggle,
	resolvePackagePathEntries,
	scanHoudiniWorkspace
} from './discovery.js';
import { changeKey, configObject } from '../../houdini/config-text.js';
import { applyPackageConfigFixes } from '../../houdini/package-config-fixes.js';
import type {
	HoudiniInstall,
	HoudiniPluginAction,
	HoudiniPluginActionResponse
} from '../../houdini/types.js';

export async function runPluginAction(
	request: Exclude<HoudiniPluginAction, { action: 'migrate-configs' | 'run-hconfig' }>
): Promise<HoudiniPluginActionResponse> {
	if (request.action === 'get-developer-config') {
		return getDeveloperPackageConfig(request);
	}
	if (request.action === 'update-developer-config') {
		return updateDeveloperPackageConfig(request);
	}
	if (request.action === 'validate-config-paths') {
		return validateConfigPaths(request);
	}
	if (request.action === 'open-path') return openInstallPath(request);
	if (request.action === 'open-hpm-plugin-folder') return openHpmPluginFolder(request);
	if (request.action === 'open-install-destination') return openInstallDestination(request);
	if (!request || typeof request.pluginId !== 'string' || !request.pluginId.trim()) {
		throw new Error('A plugin id is required.');
	}
	if (request.action === 'open-source') {
		if (typeof request.sourcePath !== 'string' || !request.sourcePath.trim()) {
			throw new Error('A source path is required.');
		}
	} else if (typeof request.installId !== 'string' || !request.installId.trim()) {
		throw new Error('An install id is required.');
	}

	const snapshot =
		request.action === 'get-config' || request.action.startsWith('open-')
			? await loadHoudiniDiscoverySnapshot()
			: null;
	const current =
		snapshot?.plugins.some((p) => p.id === request.pluginId) &&
		(request.action !== 'open-package-folder' ||
			snapshot.installs.some((i) => i.id === request.installId))
			? snapshot
			: await scanHoudiniWorkspace({ stage: 'plugins', pluginIds: [request.pluginId] });
	const plugin = current.plugins.find((candidate) => candidate.id === request.pluginId);
	if (!plugin) throw new Error(`Plugin ${request.pluginId} was not found in the discovery scan.`);

	if (request.action === 'open-source') {
		const source = plugin.sources?.find(
			(candidate) =>
				candidate.exists &&
				(samePath(candidate.path, request.sourcePath) ||
					(candidate.checkoutRoot && samePath(candidate.checkoutRoot, request.sourcePath)))
		);
		if (source) {
			await openPath(
				source.checkoutRoot && samePath(source.checkoutRoot, request.sourcePath)
					? source.checkoutRoot
					: source.path
			);
			return { message: `Opened ${plugin.name} source folder.` };
		}
		const versionSources =
			plugin.sources?.filter(
				(candidate) =>
					candidate.exists &&
					/[\\/]versions[\\/][0-9a-f]{7,64}(?:-[^\\/]+)?(?:[\\/]|$)/i.test(candidate.path)
			) ?? [];
		if (versionSources.length === 1) {
			await openPath(versionSources[0].path);
			return { message: `Opened ${plugin.name} source folder.` };
		}
		throw new Error(`${plugin.name} has no available source folder at that path.`);
	}
	if (request.action === 'open-package-folder') {
		const install = current.installs.find((candidate) => candidate.id === request.installId);
		if (!install) throw new Error(`${plugin.name} was not found for this Houdini install.`);
		const packageRoot = documentsPackageRoot(install);
		if (!packageRoot)
			throw new Error(`${plugin.name} has no Documents package folder for this Houdini install.`);
		await openPath(packageRoot);
		return { message: `Opened ${install.label} package folder.` };
	}
	if (
		request.action !== 'open-config' &&
		request.action !== 'get-config' &&
		request.action !== 'update-config' &&
		request.action !== 'set-enabled'
	) {
		throw new Error('Unknown plugin action.');
	}

	const matches = current.targets.filter(
		(t) =>
			t.pluginId === request.pluginId &&
			t.installId === request.installId &&
			(!request.packagePath || t.packagePath === request.packagePath)
	);
	if (matches.length > 1) throw Error('Select a specific config in Configure.');
	const target = matches[0];
	if (!target?.packagePath)
		throw new Error(`${plugin.name} has no discovered package config for this Houdini install.`);
	if (request.action === 'get-config') {
		return {
			message: `Loaded ${target.packageFile}.`,
			configText: await readFile(target.packagePath, 'utf8'),
			config: request.raw ? undefined : await readPackageValue(target.packagePath),
			packagePath: target.packagePath
		};
	}
	if (request.action !== 'open-config' && target.origin !== 'user')
		throw Error('Shared and system packages are read-only in HPM.');
	if (request.action === 'update-config') {
		if (request.configText !== undefined) {
			if (typeof request.configText !== 'string' || !request.configText.trim()) {
				throw new Error('Manual config text must be a non-empty JSON string.');
			}
			await writePackageConfigText(target.packagePath, request.configText);
			return {
				message: `Updated ${target.packageFile}.`,
				discovery: await scanHoudiniWorkspace({ stage: 'plugins' })
			};
		}
		if (
			request.writeHpath !== false &&
			request.keepPathAlias !== 'HOUDINI_PATH' &&
			request.replacePathAlias !== 'HOUDINI_PATH' &&
			!validHpath(request.hpath)
		) {
			throw new Error('A valid local plugin source path is required.');
		}
		if (request.keepPathAlias === 'HOUDINI_PATH') {
			if (target.pathAliasConflict?.hpathUsedAsVariable)
				throw new Error('Replace $hpath references before removing hpath.');
		} else if (
			!request.replacePathAlias &&
			!request.preservePathAliases &&
			target.pathAliasConflict?.houdiniPathUsedAsVariable
		) {
			throw new Error('Replace $HOUDINI_PATH references before removing HOUDINI_PATH.');
		}
		const packageValue = applyPackageConfigFixes(
			await readPackageValue(target.packagePath),
			request
		);
		await writePackageValue(target.packagePath, packageValue);
		return {
			message: `Updated ${target.packageFile}.`,
			discovery: await scanHoudiniWorkspace({ stage: 'plugins' })
		};
	}
	if (request.action === 'open-config') {
		await openPath(target.packagePath);
		return { message: `Opened ${target.packageFile}.` };
	}
	if (
		target.conditional ||
		current.targets.some(
			(t) => t.packagePath === target.packagePath && t.installId !== request.installId
		)
	)
		throw Error('Use Configure to review the build conditions for this shared package.');
	if (
		request.enabled &&
		current.targets.some(
			(t) =>
				t.installId === request.installId &&
				t.pluginId === request.pluginId &&
				t.packagePath &&
				t.packagePath !== target.packagePath &&
				t.enabled !== false
		)
	)
		throw Error('Switch versions in Configure to avoid activating two versions.');
	const written = await setPackageEnabled(target.packagePath, request.enabled);
	return {
		message: `${plugin.name} ${request.enabled ? 'enabled' : 'disabled'} for the selected Houdini install.`,
		discovery: await recordPackageToggle(
			request.installId,
			target.packagePath,
			request.enabled,
			written
		)
	};
}

async function validateConfigPaths(
	request: Extract<HoudiniPluginAction, { action: 'validate-config-paths' }>
): Promise<HoudiniPluginActionResponse> {
	if (typeof request.installId !== 'string' || !request.installId.trim()) {
		throw new Error('A Houdini install is required.');
	}
	if (typeof request.configText !== 'string' || !request.configText.trim()) {
		throw new Error('Config text must be a non-empty JSON string.');
	}
	let config: unknown;
	try {
		config = JSON.parse(request.configText);
	} catch {
		throw new Error('Config text must contain valid JSON.');
	}
	if (!config || typeof config !== 'object' || Array.isArray(config)) {
		throw new Error('Config text must contain a JSON object.');
	}
	const current =
		(await loadHoudiniDiscoverySnapshot()) ??
		(await scanHoudiniWorkspace({
			stage: 'plugins',
			...(request.pluginId ? { pluginIds: [request.pluginId] } : {})
		}));
	const install = current.installs.find((candidate) => candidate.id === request.installId);
	if (!install) throw new Error('The Houdini install was not found.');
	const packageDirectory =
		install.packageRoots.find((root) => root.origin === 'user')?.path ?? install.packageDirectory;
	if (!packageDirectory) throw new Error('The Houdini install has no package directory.');
	const resolvedEntries = resolvePackagePathEntries(
		config as Record<string, unknown>,
		{
			...install.variables,
			houdini_version: install.version + '.' + install.build,
			houdini_os: install.platform.toLowerCase()
		},
		packageDirectory
	);
	const missingPaths = await findMissingPackagePaths(
		resolvedEntries.map((entry) => entry.resolved)
	);
	const missingResolved = new Set(missingPaths.map((entry) => path.normalize(entry).toLowerCase()));
	const missingPathValues = resolvedEntries
		.filter((entry) => missingResolved.has(path.normalize(entry.resolved).toLowerCase()))
		.map((entry) => entry.raw)
		.filter((entry, index, all) => all.indexOf(entry) === index);
	return {
		message: missingPaths.length
			? `Found ${missingPaths.length} missing package path${missingPaths.length === 1 ? '' : 's'}.`
			: 'All package paths exist.',
		missingPaths,
		missingPathValues
	};
}

export async function writableUserPackageDirectory(install: HoudiniInstall): Promise<string> {
	const userRoots = install.packageRoots
		.filter((root) => root.origin === 'user')
		.map((root) => root.path);
	const expectedVersionDirectory = `houdini${install.version}`.toLowerCase();
	const documentsRoot = userRoots.find((root) => {
		const normalizedRoot = path.normalize(root);
		return (
			path.basename(normalizedRoot).toLowerCase() === 'packages' &&
			path.basename(path.dirname(normalizedRoot)).toLowerCase() === expectedVersionDirectory &&
			path.basename(path.dirname(path.dirname(normalizedRoot))).toLowerCase() === 'documents'
		);
	});
	if (documentsRoot) return documentsRoot;
	for (const root of userRoots) if (await isDirectory(root)) return root;
	return userRoots[0] ?? install.packageDirectory;
}

export async function readPackageValue(packagePath: string): Promise<Record<string, unknown>> {
	try {
		const parsed = JSON.parse(await readFile(packagePath, 'utf8')) as unknown;
		if (!isRecord(parsed)) throw new Error('Package JSON root must be an object.');
		return parsed;
	} catch (error) {
		throw new Error(
			`Cannot read ${path.basename(packagePath)}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error }
		);
	}
}

export async function writePackageConfigText(
	packagePath: string,
	configText: string
): Promise<void> {
	if (!configText.trim()) throw new Error('Manual config text must be a non-empty JSON string.');
	let parsed: unknown;
	try {
		parsed = JSON.parse(configText) as unknown;
	} catch (error) {
		throw new Error(
			`Manual config text must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error }
		);
	}
	if (!isRecord(parsed)) throw new Error('Manual config JSON root must be an object.');
	await writeFile(packagePath, `${configText.trimEnd()}\n`, 'utf8');
}

export function safeDeveloperPackageFile(packageFile: string): string {
	const trimmed = typeof packageFile === 'string' ? packageFile.trim() : '';
	if (
		!trimmed ||
		trimmed === '.' ||
		trimmed === '..' ||
		/[\\/:*?"<>|\0\r\n]/.test(trimmed) ||
		!trimmed.toLowerCase().endsWith('.json')
	) {
		throw new Error(
			'A package manifest filename must be a single .json filename without path separators.'
		);
	}
	return trimmed;
}

export function developerPackagePath(packageRoot: string, packageFile: string): string {
	const safePackageRoot = path.resolve(packageRoot);
	const safeFile = safeDeveloperPackageFile(packageFile);
	const packagePath = path.resolve(safePackageRoot, safeFile);
	if (path.dirname(packagePath) !== safePackageRoot) {
		throw new Error('The developer package filename is outside the user package directory.');
	}
	return packagePath;
}

async function getDeveloperPackageConfig(
	request: Extract<HoudiniPluginAction, { action: 'get-developer-config' }>
): Promise<HoudiniPluginActionResponse> {
	const install = await selectedDeveloperInstall(request.installId);
	const packageRoot = await writableUserPackageDirectory(install);
	const packagePath = developerPackagePath(packageRoot, request.packageFile);
	try {
		await stat(packagePath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return {
				message: `No existing developer package config named ${path.basename(packagePath)} was found.`,
				config: {},
				packagePath
			};
		}
		throw error;
	}
	return {
		message: `Loaded developer package config ${path.basename(packagePath)}.`,
		config: await readPackageValue(packagePath),
		packagePath
	};
}

async function updateDeveloperPackageConfig(
	request: Extract<HoudiniPluginAction, { action: 'update-developer-config' }>
): Promise<HoudiniPluginActionResponse> {
	const install = await selectedDeveloperInstall(request.installId);
	const packageRoot = await writableUserPackageDirectory(install);
	await mkdir(packageRoot, { recursive: true });
	const packagePath = developerPackagePath(packageRoot, request.packageFile);
	await writePackageConfigText(packagePath, request.configText);
	return {
		message: `Saved ${path.basename(packagePath)} to the ${install.label} user package directory.`,
		packagePath,
		discovery: await scanHoudiniWorkspace({ stage: 'plugins' })
	};
}

async function selectedDeveloperInstall(installId: string): Promise<HoudiniInstall> {
	if (typeof installId !== 'string' || !installId.trim()) {
		throw new Error('A Houdini install is required.');
	}
	const current = await scanHoudiniWorkspace({ stage: 'installs' });
	const install = current.installs.find((candidate) => candidate.id === installId);
	if (!install) throw new Error('The selected Houdini install was not found.');
	return install;
}

export async function writePackageValue(
	packagePath: string,
	packageValue: Record<string, unknown>
): Promise<void> {
	await writeFile(packagePath, `${JSON.stringify(packageValue, null, 2)}\n`, 'utf8');
}

export function safePackageFile(packageFile: string): string {
	if (!packageFile || packageFile === '.' || packageFile === '..' || /[\\/:\0]/.test(packageFile))
		throw new Error('A discovered plugin package filename is invalid.');
	return packageFile;
}

// Navigation should use the same discovered paths as the visible Library.
async function folderDiscovery(installId: string, pluginId?: string) {
	const saved = await loadHoudiniDiscoverySnapshot();
	if (saved?.installs.some((i) => i.id === installId)) return saved;
	return scanHoudiniWorkspace(
		pluginId ? { stage: 'plugins', pluginIds: [pluginId] } : { stage: 'installs' }
	);
}

async function openInstallPath(
	request: Extract<HoudiniPluginAction, { action: 'open-path' }>
): Promise<HoudiniPluginActionResponse> {
	if (typeof request.installId !== 'string' || !request.installId.trim())
		throw new Error('An install id is required.');
	if (typeof request.path !== 'string' || !request.path.trim())
		throw new Error('A path is required.');
	const current = await folderDiscovery(request.installId);
	const install = current.installs.find((candidate) => candidate.id === request.installId);
	if (!install) throw new Error('The Houdini install was not found.');
	const allowedPaths = [
		install.hfs,
		install.hconfig,
		install.userPreferences,
		install.packageDirectory,
		...install.packageRoots.map((root) => root.path)
	];
	if (!allowedPaths.some((allowedPath) => samePath(allowedPath, request.path)))
		throw new Error('That path is not associated with the selected Houdini install.');
	const pathToOpen = samePath(install.hconfig, request.path)
		? path.dirname(request.path)
		: request.path;
	await openPath(pathToOpen);
	return { message: `Opened ${path.basename(pathToOpen)}.` };
}

async function openHpmPluginFolder(
	request: Extract<HoudiniPluginAction, { action: 'open-hpm-plugin-folder' }>
): Promise<HoudiniPluginActionResponse> {
	if (typeof request.pluginId !== 'string' || !request.pluginId.trim())
		throw new Error('A plugin id is required.');
	if (typeof request.installId !== 'string' || !request.installId.trim())
		throw new Error('An install id is required.');

	const pluginIdParts = request.pluginId.trim().split(':');
	let pluginSlug: string | undefined;
	if (pluginIdParts.length === 2 && pluginIdParts[0] === 'package') {
		const packageSlug = pluginIdParts[1];
		if (/^[a-z0-9-]+$/.test(packageSlug)) pluginSlug = packageSlug;
	} else if (pluginIdParts.length === 2 && pluginIdParts[0] === 'github') {
		const repositoryParts = pluginIdParts[1].split('/');
		if (
			repositoryParts.length === 2 &&
			repositoryParts.every((part) => /^[a-z0-9_.-]+$/i.test(part) && part !== '.' && part !== '..')
		) {
			pluginSlug = repositoryParts[1].toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
		}
	}
	if (
		!pluginSlug ||
		pluginSlug === '.' ||
		pluginSlug === '..' ||
		/[\\/:*?"<>|\0]/.test(pluginSlug)
	) {
		throw new Error('The plugin id cannot be used as an HPM folder name.');
	}

	const current = await folderDiscovery(request.installId, request.pluginId);
	const install = current.installs.find((candidate) => candidate.id === request.installId);
	if (!install) throw new Error('The Houdini install was not found.');
	if (!install.userPreferences || !path.isAbsolute(install.userPreferences)) {
		throw new Error('The Houdini install has no valid user preferences folder.');
	}

	const pluginsDirectory = path.join(path.dirname(install.userPreferences), 'HPM', 'plugins');
	await mkdir(pluginsDirectory, { recursive: true });
	const pluginDirectory = path.join(pluginsDirectory, pluginSlug);
	const pluginFolderExists = await isDirectory(pluginDirectory);
	const target = pluginFolderExists ? pluginDirectory : pluginsDirectory;
	await openPath(target);
	return {
		message: pluginFolderExists ? 'Opened HPM plugin folder.' : 'Opened HPM plugins folder.',
		openedPath: path.normalize(target),
		folderExists: pluginFolderExists
	};
}

async function openInstallDestination(
	request: Extract<HoudiniPluginAction, { action: 'open-install-destination' }>
): Promise<HoudiniPluginActionResponse> {
	if (typeof request.pluginId !== 'string' || !request.pluginId.trim()) {
		throw new Error('A plugin id is required.');
	}
	if (typeof request.installId !== 'string' || !request.installId.trim()) {
		throw new Error('An install id is required.');
	}
	if (
		typeof request.destinationPath !== 'string' ||
		!request.destinationPath.trim() ||
		/[\0\r\n]/.test(request.destinationPath) ||
		!path.isAbsolute(request.destinationPath)
	) {
		throw new Error('An absolute plugin destination path is required.');
	}
	if (request.mode !== 'open' && request.mode !== 'reveal') {
		throw new Error('A valid plugin destination action mode is required.');
	}

	const current = await folderDiscovery(request.installId, request.pluginId);
	const install = current.installs.find((candidate) => candidate.id === request.installId);
	if (!install) throw new Error('The Houdini install was not found.');

	const destinationPath = path.normalize(request.destinationPath);
	const target = current.targets?.find(
		(candidate) =>
			candidate.pluginId === request.pluginId && candidate.installId === request.installId
	);
	const payloadPath =
		target?.payloadPath && (await isDirectory(target.payloadPath))
			? path.normalize(target.payloadPath)
			: null;
	const exactDestination = payloadPath ?? destinationPath;
	const destinationExists = await isDirectory(exactDestination);
	const folderToOpen = destinationExists ? exactDestination : path.dirname(exactDestination);
	if (!destinationExists) await mkdir(folderToOpen, { recursive: true });
	await openPath(folderToOpen, destinationExists ? request.mode : 'open');
	return {
		message: destinationExists
			? request.mode === 'reveal'
				? payloadPath
					? 'Revealed plugin version folder.'
					: 'Revealed plugin installation folder.'
				: payloadPath
					? 'Opened plugin version folder.'
					: 'Opened plugin installation folder.'
			: 'Opened the parent folder for plugin installation.'
	};
}

function validHpath(value: string | undefined): value is string {
	return typeof value === 'string' && Boolean(value.trim()) && !/[\0\r\n]/.test(value);
}
function samePath(left: string, right: string): boolean {
	const normalizedLeft = path.normalize(left);
	const normalizedRight = path.normalize(right);
	return process.platform === 'win32'
		? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
		: normalizedLeft === normalizedRight;
}
function documentsPackageRoot(install: HoudiniInstall): string | null {
	const expectedVersionDirectory = `houdini${install.version}`.toLowerCase();
	return (
		install.packageRoots.find(({ path: root, origin }) => {
			const normalizedRoot = path.normalize(root);
			return (
				origin === 'user' &&
				path.basename(normalizedRoot).toLowerCase() === 'packages' &&
				path.basename(path.dirname(normalizedRoot)).toLowerCase() === expectedVersionDirectory &&
				path.basename(path.dirname(path.dirname(normalizedRoot))).toLowerCase() === 'documents'
			);
		})?.path ?? null
	);
}
async function setPackageEnabled(packagePath: string, enabled: boolean) {
	const original = await readFile(packagePath, 'utf8');
	const packageValue = configObject(original);
	if (packageValue.enable !== undefined && typeof packageValue.enable !== 'boolean')
		throw Error('Use Configure to preserve this enable expression.');
	const updated = changeKey(original, ['enable'], enabled);
	await writeFile(packagePath, updated, 'utf8');
	return updated;
}
async function openPath(target: string, mode: 'open' | 'reveal' = 'open'): Promise<void> {
	let targetStats;
	try {
		targetStats = await stat(target);
	} catch (error) {
		throw new Error(
			`Cannot open ${target}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error }
		);
	}
	const command =
		process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
	const normalizedTarget = path.normalize(target);
	const reveal = mode === 'reveal';
	const args =
		process.platform === 'win32'
			? reveal
				? ['/d', '/c', 'start', '', '/b', 'explorer.exe', `/select,${normalizedTarget}`]
				: targetStats.isDirectory()
					? ['/d', '/c', 'start', '', '/b', 'explorer.exe', normalizedTarget]
					: ['/d', '/c', 'start', '', '/b', normalizedTarget]
			: process.platform === 'darwin'
				? reveal
					? ['-R', normalizedTarget]
					: [normalizedTarget]
				: [reveal ? path.dirname(normalizedTarget) : normalizedTarget];
	const child = spawn(command, args, { stdio: 'ignore', windowsHide: true });
	child.unref?.();
}
async function isDirectory(filePath: string): Promise<boolean> {
	try {
		return (await stat(filePath)).isDirectory();
	} catch {
		return false;
	}
}
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
