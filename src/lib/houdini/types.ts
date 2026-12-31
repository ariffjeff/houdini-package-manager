import type { PackageConfigFixPlan, PackagePathAliasLocationIssue } from './package-config-fixes';

export type { PackagePathAliasLocationIssue } from './package-config-fixes';

export type HoudiniPlatform = 'Windows' | 'Linux' | 'macOS' | 'Unknown';

export type InstallHealth = 'ready' | 'warning' | 'error';

export type PackageOrigin = 'user' | 'install' | 'site' | 'unknown';

export type PluginVersionSource = 'package' | 'git' | 'filename' | 'unknown';

export type HoudiniScanStage = 'all' | 'installs' | 'plugins' | 'git';

export type HoudiniDiscoveryStage = Exclude<HoudiniScanStage, 'all'>;

export type KnownIssueKind =
	| 'removed-hpm-source'
	| 'missing-source'
	| 'deprecated-path'
	| 'duplicate-path-aliases'
	| 'invalid-path-alias-location'
	| 'undefined-variable-reference'
	| 'invalid-package-json'
	| 'warning'
	| 'stale-hpm-metadata'
	| 'invalid-hpm-metadata'
	| 'incompatible';

export type HoudiniScanRequest = {
	stage: HoudiniScanStage;
	pluginIds?: string[];
};

export type PackageLoadState = 'Loaded' | 'Skipped' | 'Disabled';
export type PluginSource = {
	checkoutRoot?: string;
	path: string;
	exists: boolean;
	version: string | null;
	versionSource: PluginVersionSource;
	gitRef?: string | null;
	gitCommit?: string | null;
	gitTag?: string | null;
	gitBranch?: string | null;
	repositoryUrl?: string | null;
	availableVersions?: string[];
	availableVersionDates?: Record<string, string>;
};

export type PluginRecord = {
	id: string;
	name: string;
	author?: string;
	description: string;
	version: string;
	license: string;
	source: string;
	tags: string[];
	packageFile: string;
	packagePath: string;
	origin: PackageOrigin;
	valid: boolean;
	versionSource?: PluginVersionSource;
	gitRef?: string | null;
	gitCommit?: string | null;
	gitTag?: string | null;
	gitBranch?: string | null;
	repositoryUrl?: string | null;
	gitSyncedAt?: string | null;
	availableVersions?: string[];
	availableVersionDates?: Record<string, string>;
	installedVersions?: string[];
	sources?: PluginSource[];
	stalePaths?: string[];
};

export type HoudiniInstall = {
	id: string;
	label: string;
	version: string;
	build: string;
	platform: HoudiniPlatform;
	architecture: string;
	role: string;
	hfs: string;
	hconfig: string;
	userPreferences: string;
	packageDirectory: string;
	packageRoots: Array<{ path: string; origin: PackageOrigin }>;
	packageCount: number;
	packageFiles: string[];
	houdiniPath: string[];
	variables: Record<string, string>;
	hconfigOutput?: string;
	hconfigExpandedOutput?: string;
	hconfigOutputCapturedAt?: string;
	health: InstallHealth;
	diagnostics: string[];
	scannedAt: string;
};

export type HoudiniDiscoveryDiagnostic = {
	severity: 'warning' | 'error';
	message: string;
	installId?: string;
};

export type PackagePathAliasConflict = {
	hpathUsedAsVariable: boolean;
	houdiniPathUsedAsVariable: boolean;
};

export type PackageConfigIssueCode =
	| 'invalid-json'
	| 'non-object'
	| 'unrecognized-config'
	| 'path-alias-conflict'
	| 'path-alias-location'
	| 'deprecated-path'
	| 'known-issue'
	| 'inspection-unavailable'
	| 'manifest-too-large';

export type PackageConfigIssue = {
	code: PackageConfigIssueCode;
	severity: 'fatal' | 'warning';
	message: string;
};

export type PackageManifestPreflight = {
	content?: string;
	recognized: boolean;
	fatal: boolean;
	issues: PackageConfigIssue[];
};

export type HoudiniDiscoveryResponse = {
	installs: HoudiniInstall[];
	plugins: PluginRecord[];
	targets: Array<{
		pluginId: string;
		installId: string;
		status: 'enabled' | 'disabled' | 'warning' | 'incompatible' | 'missing';
		enabled?: boolean;
		conditional?: boolean;
		artifactVersion: string | null;
		resolvedVersion?: string | null;
		resolvedCommit?: string | null;
		payloadPath?: string | null;
		hpmMetadataStale?: boolean;
		hpmMetadataSource?: 'git' | 'hpm' | 'unknown';
		hpmMetadataInvalid?: boolean;
		packageFile: string;
		packagePath: string | null;
		sourcePaths?: string[];
		loadState?: PackageLoadState;
		effectivePaths?: string[];
		usesLegacyPath?: boolean;
		pathAliasConflict?: PackagePathAliasConflict;
		pathAliasLocationIssue?: PackagePathAliasLocationIssue;
		undefinedVariableReferences?: string[];
		issueKinds?: KnownIssueKind[];
		stalePaths?: string[];
		missingPaths?: string[];
		origin: PackageOrigin | null;
		note: string;
		issues?: string[];
	}>;
	scannedAt: string;
	stageScannedAt: Record<HoudiniDiscoveryStage, string | null>;
	gitSyncedAt: string | null;
	gitSyncedPluginIds: string[];
	persistedAt: string | null;
	source: 'live' | 'saved';
	diagnostics: HoudiniDiscoveryDiagnostic[];
};

export type InstallPluginIdentity =
	| { pluginId: string; repositoryUrl?: never; packageFile?: string }
	| { repositoryUrl: string; pluginId?: never; packageFile?: string };

export type InstallPluginRequest = InstallPluginIdentity & {
	packageFile?: string;
	generatedConfigText?: string;
	correctedConfigText?: string;
	includeHpmMetadata?: boolean;
	pluginName?: string;
	version: string;
	resolvedCommit?: string;
	existingContentsAction?: 'adopt-known-git' | 'archive';
	destinationFingerprint?: string;
	archiveId?: string;
	installIds: string[];
	destinationPath: string;
};

export type PluginDestinationPreflightRequest = {
	destinationPath: string;
	repositoryUrl: string;
	packageFile: string;
};

export type PluginDestinationEntry = {
	name: string;
	kind: 'file' | 'directory' | 'symlink' | 'other';
	size?: number;
};

export type PluginDestinationGitInfo = {
	origin?: string;
	commit?: string;
	dirty?: boolean;
	manifestMatchesHead?: boolean;
	originMatches?: boolean;
};

export type PluginDestinationPreflight = {
	destinationPath: string;
	exists?: boolean;
	fingerprint: string;
	state: 'empty' | 'hpm-managed' | 'known-git' | 'unknown' | 'collection-root';
	entries: PluginDestinationEntry[];
	git?: PluginDestinationGitInfo;
	unsafeEntries: string[];
	archivePlan?: {
		archiveId: string;
		proposedPath: string;
	};
};

export type InstallPluginResponse = {
	message: string;
	discovery: HoudiniDiscoveryResponse;
	resolvedVersion: string;
	resolvedCommit: string;
	resolvedPath: string;
	archivePath?: string;
	adoptedCommit?: string;
	payloads: Array<{
		installId: string;
		packagePath: string;
		payloadPath: string;
		resolvedCommit: string;
		resolvedVersion: string;
	}>;
};

export type InstallProgress = {
	stage: 'downloading' | 'resolving' | 'checking-out' | 'installing';
	percentage?: number;
	message: string;
};

export type HoudiniPluginMigrationRequest = {
	action: 'migrate-configs';
	destinationInstallId?: string;
	sources: Array<{
		pluginId: string;
		sourceInstallId: string;
		packagePath?: string;
		mode?: 'copy' | 'move';
		destinationInstallIds?: string[];
	}>;
};

export type HoudiniPluginAction =
	| HoudiniPluginMigrationRequest
	| { action: 'run-hconfig'; installId: string; expandShortPaths?: boolean }
	| { action: 'get-developer-config'; installId: string; packageFile: string }
	| {
			action: 'update-developer-config';
			installId: string;
			packageFile: string;
			configText: string;
	  }
	| { action: 'open-path'; installId: string; path: string }
	| { action: 'open-hpm-plugin-folder'; pluginId: string; installId: string }
	| {
			action: 'open-install-destination';
			pluginId: string;
			installId: string;
			destinationPath: string;
			mode: 'open' | 'reveal';
	  }
	| { action: 'open-config'; packagePath?: string; pluginId: string; installId: string }
	| {
			action: 'get-config';
			raw?: boolean;
			packagePath?: string;
			pluginId: string;
			installId: string;
	  }
	| { action: 'validate-config-paths'; pluginId?: string; installId: string; configText: string }
	| ({
			action: 'update-config';
			packagePath?: string;
			pluginId: string;
			installId: string;
			configText?: string;
	  } & PackageConfigFixPlan)
	| { action: 'open-package-folder'; pluginId: string; installId: string }
	| { action: 'open-source'; pluginId: string; sourcePath: string }
	| {
			action: 'set-enabled';
			packagePath?: string;
			pluginId: string;
			installId: string;
			enabled: boolean;
	  };

export type HoudiniPluginActionResponse = {
	message: string;
	openedPath?: string;
	folderExists?: boolean;
	output?: string;
	rawOutput?: string;
	expandedOutput?: string;
	discovery?: HoudiniDiscoveryResponse;
	config?: Record<string, unknown>;
	configText?: string;
	packagePath?: string;
	missingPaths?: string[];
	missingPathValues?: string[];
};
