import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { scanHoudiniWorkspace } from './discovery.js';
import {
	readPackageValue,
	safePackageFile,
	writableUserPackageDirectory,
	writePackageValue
} from './plugin-actions.js';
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
		const sourceTarget = current.targets.find(
			(target) => target.pluginId === plugin.id && target.installId === source.sourceInstallId
		);
		if (!sourceTarget?.packagePath) continue;
		const destinationInstallIds = source.destinationInstallIds?.length
			? source.destinationInstallIds
			: request.destinationInstallId
				? [request.destinationInstallId]
				: [];
		if (!destinationInstallIds.length) continue;
		const packageValue = await readPackageValue(sourceTarget.packagePath);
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
			await writePackageValue(
				path.join(
					packageDirectory,
					safePackageFile(sourceTarget.packageFile || plugin.packageFile)
				),
				packageValue
			);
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
