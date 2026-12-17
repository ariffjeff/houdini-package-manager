import type { PackageManifestPreflight } from '#lib/houdini/types.ts';

export type PluginDiscoveryVersion = {
	value: string;
	label?: string;
	kind: 'tag' | 'commit';
	isLatest?: boolean;
	isInstalled?: boolean;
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

export type ConfigureDialogPersistedState = {
	draft: {
		packageFile: string;
		version: string;
		selectedInstallIds: string[];
		destinationChoice: string;
		customDestination: string;
		manifestText: string;
		manifestTextInitial: string;
		openInstalledFolder: boolean;
		openInstalledConfig: boolean;
	};
	manifestEditMode: 'controls' | 'manual';
	includeHpmMetadata: boolean;
	hpmMetadataChanged: boolean;
	manifestDestination: string;
	versionQuery?: string;
	showNonTaggedCommits?: boolean;
	applyConfigPreviewOpen?: boolean;
	manifestFixState: {
		applyJsonSyntaxFix: boolean;
		jsonSyntaxFixText: string;
		applyAddPathFix: boolean;
		applySourcePathFix: boolean;
		sourcePathFixPath: string;
		applyPathAliasFix: boolean;
		applyPathAliasLocationFix: boolean;
		migrateLegacyPath: boolean;
		legacyPathAlias: 'hpath' | 'HOUDINI_PATH';
	};
};

export type PluginDiscoveryCandidate = {
	id: string;
	source: PluginDiscoverySource;
	mode: 'install' | 'edit';
	editContext?: PluginDiscoveryEditContext;
	configureState?: ConfigureDialogPersistedState;
	catalogId?: string;
	pinnedCommit?: string;
	manifestBlobSha?: string;
	pinnedTag?: string;
	provenanceByVersion?: Record<
		string,
		{
			commit: string;
			manifestBlobSha?: string;
		}
	>;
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
	pinnedCommit?: string;
	manifestBlobSha?: string;
	pinnedTag?: string;
	provenanceByVersion?: Record<
		string,
		{
			commit: string;
			manifestBlobSha?: string;
		}
	>;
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
