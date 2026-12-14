import type { PackageManifestPreflight } from '#lib/houdini/types.ts';

export type PluginDiscoveryVersion = {
	value: string;
	label?: string;
	kind: 'tag' | 'commit';
	isLatest?: boolean;
	date?: string;
	url?: string;
};

export type PluginDiscoverySource = 'catalog' | 'github';

export type PluginManifestSource = 'catalog' | 'repository';

export type PluginDiscoveryEditContext = {
	pluginId: string;
	installId: string;
	packageFile: string;
	currentVersion: string;
};

export type PluginDiscoveryCandidate = {
	id: string;
	source: PluginDiscoverySource;
	mode: 'install' | 'edit';
	editContext?: PluginDiscoveryEditContext;
	catalogId?: string;
	pinnedCommit?: string;
	manifestBlobSha?: string;
	pinnedTag?: string;
	name: string;
	description: string;
	author: string;
	license: string;
	repositoryUrl: string;
	owner: string;
	repository: string;
	defaultBranch: string;
	versions: PluginDiscoveryVersion[];
	packageFile: string;
	packageFiles: string[];
	manifestPreflight: Record<string, PackageManifestPreflight>;
	manifestSource: PluginManifestSource;
	warnings: string[];
	tags: string[];
};

export type PluginDiscoveryResult = {
	input: string;
	candidate?: PluginDiscoveryCandidate;
	error?: string;
};

export type ResolvePluginRepositoriesRequest = {
	urls: string[];
};

export type ResolvePluginRepositoriesResponse = {
	results: PluginDiscoveryResult[];
};

export type PluginCatalogEntry = {
	id: string;
	pinnedCommit: string;
	manifestBlobSha: string;
	pinnedTag?: string;
	name: string;
	description: string;
	author: string;
	license: string;
	repositoryUrl: string;
	packageFile: string;
	tags: string[];
};

export type PluginCatalogResponse = {
	plugins: PluginCatalogEntry[];
};
