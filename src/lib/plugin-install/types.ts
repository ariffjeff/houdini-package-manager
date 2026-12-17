import type { InstallPluginIdentity, PackageManifestPreflight } from '#lib/houdini/types.ts';
import type {
	PluginDiscoveryEditContext,
	PluginDiscoverySource
} from '#lib/plugin-discovery/types.ts';

export type { InstallPluginIdentity } from '#lib/houdini/types.ts';

export type InstallDialogState = 'idle' | 'working' | 'success' | 'error';

export type ConfigureDialogMode = 'install' | 'edit';
export type ConfigureDialogEditContext = PluginDiscoveryEditContext;

export type InstallVersionOption = {
	value: string;
	label?: string;
	kind: 'tag' | 'commit';
	isLatest?: boolean;
	isInstalled?: boolean;
	date?: string;
	url?: string;
};

export type InstallDialogOptions = {
	openInstalledFolder: boolean;
	openInstalledConfig: boolean;
};

export type InstallDialogSelection = {
	packageFile: string;
	version: string;
	resolvedCommit?: string;
	resolvedPath?: string;
	existingContentsAction?: 'adopt-known-git' | 'archive';
	destinationFingerprint?: string;
	archiveId?: string;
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
	identity: InstallPluginIdentity;
};

/**
 * Normalize recipes written before install identity enforced the plugin-id /
 * repository-url XOR. For legacy records that contain both, repository URL
 * wins; packageFile remains part of that identity for repository installs.
 */
export function normalizeInstallJobRecipe(recipe: InstallJobRecipe): InstallJobRecipe {
	const rawIdentity = (recipe as { identity?: unknown }).identity;
	if (!rawIdentity || typeof rawIdentity !== 'object') return recipe;

	const identity = rawIdentity as {
		pluginId?: unknown;
		repositoryUrl?: unknown;
		packageFile?: unknown;
	};
	const packageFile =
		typeof identity.packageFile === 'string' ? { packageFile: identity.packageFile } : {};

	if (typeof identity.repositoryUrl === 'string' && identity.repositoryUrl) {
		return {
			...recipe,
			identity: { repositoryUrl: identity.repositoryUrl, ...packageFile }
		};
	}

	const pluginId =
		typeof identity.pluginId === 'string' && identity.pluginId
			? identity.pluginId
			: typeof recipe.plugin?.id === 'string' && recipe.plugin.id
				? recipe.plugin.id
				: undefined;
	if (!pluginId) return recipe;

	return { ...recipe, identity: { pluginId, ...packageFile } };
}
