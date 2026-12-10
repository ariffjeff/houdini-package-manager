import type { PackageManifestPreflight } from '$lib/houdini/types';
import type { PluginDiscoverySource } from '$lib/plugin-discovery/types';

export type InstallDialogState = 'idle' | 'working' | 'success' | 'error';

export type InstallVersionOption = {
	value: string;
	label?: string;
	kind: 'tag' | 'commit';
	isLatest?: boolean;
};

export type InstallDialogOptions = {
	openInstalledFolder: boolean;
	openInstalledConfig: boolean;
};

export type InstallDialogSelection = {
	packageFile: string;
	version: string;
	installIds: string[];
	destinationPath: string;
	includeHpmMetadata: boolean;
	generatedConfigText: string;
	correctedConfigText?: string;
};

export type InstallDialogPlugin = {
	id: string;
	name: string;
	repositoryUrl?: string | null;
	packageFile?: string;
	packageFiles?: string[];
	manifestPreflight?: Record<string, PackageManifestPreflight>;
	provenanceSource?: PluginDiscoverySource;
	pinnedCommit?: string;
	manifestBlobSha?: string;
};

/**
 * Serializable data needed to repeat an installation after the in-memory job
 * state has been lost. Keep callbacks and runtime-only values out of this type.
 */
export type InstallJobRecipe = {
	plugin: Pick<InstallDialogPlugin, 'id' | 'name'> &
		Partial<Pick<InstallDialogPlugin, 'repositoryUrl' | 'packageFile' | 'packageFiles'>>;
	selection: InstallDialogSelection;
	options: InstallDialogOptions;
	installs: Array<{ id: string; label: string }>;
	identity: {
		pluginId: string;
		repositoryUrl?: string;
		packageFile?: string;
	};
};
