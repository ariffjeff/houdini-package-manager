import { mkdir, rm, copyFile, constants } from 'node:fs/promises';
import path from 'node:path';
import { scanHoudiniWorkspace } from './discovery.js';
import { safePackageFile, writableUserPackageDirectory } from './plugin-actions.js';
import type {
	HoudiniPluginActionResponse,
	HoudiniPluginMigrationRequest
} from '../../houdini/types.js';

export async function migratePluginConfigs(
	request: HoudiniPluginMigrationRequest
): Promise<HoudiniPluginActionResponse> {
	validatePluginMigrationRequest(request);
	const pluginIds = request.sources.map(({ pluginId }) => pluginId);
	const current = await scanHoudiniWorkspace({ stage: 'plugins', pluginIds });
	const selectedPlugins = request.sources.map(({ pluginId }) => {
		const plugin = current.plugins.find((candidate) => candidate.id === pluginId);
		if (!plugin) throw new Error(`Plugin ${pluginId} was not found in the discovery scan.`);
		return plugin;
	});
	let copiedConfigs = 0;
	let movedConfigs = 0;
	for (const [index, plugin] of selectedPlugins.entries()) {
		const source = request.sources[index];
		const candidates = current.targets.filter(
			(t) =>
				t.pluginId === plugin.id &&
				t.installId === source.sourceInstallId &&
				(!source.packagePath || source.packagePath === t.packagePath)
		);
		if (candidates.length > 1)
			throw Error('Multiple configs found. Duplicate the specific file in Configure.');
		const sourceTarget = candidates[0];
		if (!sourceTarget?.packagePath)
			throw Error('The source config is no longer available. Refresh the selection.');
		if (sourceTarget.origin !== 'user')
			throw Error('Shared and system packages are read-only in HPM.');
		const destinationInstallIds = source.destinationInstallIds?.length
			? source.destinationInstallIds
			: request.destinationInstallId
				? [request.destinationInstallId]
				: [];
		if (!destinationInstallIds.length) continue;

		const mode = source.mode ?? 'copy';
		for (const destinationInstallId of destinationInstallIds) {
			const selectedDestination = current.installs.find(
				(install) => install.id === destinationInstallId
			);
			if (!selectedDestination) {
				throw new Error(`Destination Houdini install ${destinationInstallId} was not found.`);
			}
			if (mode === 'move' && destinationInstallId === source.sourceInstallId) {
				throw new Error(`Cannot move ${plugin.name} back into its source Houdini install.`);
			}
			const packageDirectory = await writableUserPackageDirectory(selectedDestination);
			await mkdir(packageDirectory, { recursive: true });
			const destination = path.join(
				packageDirectory,
				safePackageFile(sourceTarget.packageFile || plugin.packageFile)
			);
			if (
				path.resolve(destination).toLowerCase() ===
				path.resolve(sourceTarget.packagePath).toLowerCase()
			)
				throw Error('Both builds share the same config. Nothing was moved.');
			if (
				current.targets.some(
					(t) =>
						t.pluginId === plugin.id &&
						t.installId === destinationInstallId &&
						t.packagePath &&
						t.enabled !== false
				)
			)
				throw Error('Destination already has an active config. Use Configure to switch versions.');
			await copyFile(sourceTarget.packagePath, destination, constants.COPYFILE_EXCL);
			copiedConfigs += 1;
		}
		if (mode === 'move') {
			await rm(sourceTarget.packagePath);
			movedConfigs += 1;
			copiedConfigs -= destinationInstallIds.length;
		}
	}
	if (!copiedConfigs && !movedConfigs)
		throw new Error('No selected plugins have a package config in the source Houdini install.');
	if (movedConfigs && !copiedConfigs) {
		return {
			message: `Moved ${movedConfigs} plugin config${movedConfigs === 1 ? '' : 's'} to the selected Houdini installs.`,
			discovery: await scanHoudiniWorkspace({ stage: 'plugins', pluginIds })
		};
	}
	const usesLegacyDestination =
		typeof request.destinationInstallId === 'string' &&
		request.sources.every((source) => !source.destinationInstallIds?.length);
	if (usesLegacyDestination && movedConfigs === 0) {
		const legacyDestination = current.installs.find(
			(install) => install.id === request.destinationInstallId
		);
		if (legacyDestination) {
			return {
				message: `Copied ${copiedConfigs} plugin config${copiedConfigs === 1 ? '' : 's'} to ${legacyDestination.label}.`,
				discovery: await scanHoudiniWorkspace({ stage: 'plugins', pluginIds })
			};
		}
	}
	return {
		message:
			movedConfigs > 0
				? `Moved ${movedConfigs} and copied ${copiedConfigs} plugin config${movedConfigs + copiedConfigs === 1 ? '' : 's'} to the selected Houdini installs.`
				: `Copied ${copiedConfigs} plugin config${copiedConfigs === 1 ? '' : 's'} to the selected Houdini installs.`,
		discovery: await scanHoudiniWorkspace({ stage: 'plugins', pluginIds })
	};
}

export function validatePluginMigrationRequest(request: HoudiniPluginMigrationRequest): void {
	if (!Array.isArray(request.sources) || !request.sources.length)
		throw new Error('At least one plugin source is required.');
	if (
		request.sources.some(
			(source) =>
				!source ||
				typeof source.pluginId !== 'string' ||
				!source.pluginId.trim() ||
				typeof source.sourceInstallId !== 'string' ||
				!source.sourceInstallId.trim() ||
				(source.mode !== undefined && source.mode !== 'copy' && source.mode !== 'move') ||
				(source.destinationInstallIds !== undefined &&
					(!Array.isArray(source.destinationInstallIds) ||
						source.destinationInstallIds.some(
							(destinationInstallId) =>
								typeof destinationInstallId !== 'string' || !destinationInstallId.trim()
						)))
		)
	)
		throw new Error('Each plugin source requires a plugin id and install id.');
	if (
		request.destinationInstallId !== undefined &&
		(typeof request.destinationInstallId !== 'string' || !request.destinationInstallId.trim())
	)
		throw new Error('A valid destination Houdini install id is required.');
	if (
		request.sources.every(
			(source) =>
				!source.destinationInstallIds?.length &&
				(!request.destinationInstallId || !request.destinationInstallId.trim())
		)
	)
		throw new Error('At least one destination Houdini install id is required.');
	const pluginIds = request.sources.map(({ pluginId }) => pluginId);
	if (new Set(pluginIds).size !== pluginIds.length) throw new Error('Plugin ids must be unique.');
}
