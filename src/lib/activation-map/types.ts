import type { Edge, Node } from '@xyflow/svelte';
import type {
	KnownIssueKind,
	PackageLoadState,
	PackageOrigin,
	PackagePathAliasConflict,
	PackagePathAliasLocationIssue
} from '../houdini/types';

export type {
	HoudiniDiscoveryDiagnostic,
	HoudiniDiscoveryResponse,
	HoudiniInstall,
	HoudiniPlatform,
	InstallHealth,
	PackageOrigin,
	PackagePathAliasConflict,
	PluginRecord
} from '../houdini/types';

export type ActivationNodeKind = 'plugin' | 'official' | 'install';

export type ActivationStatus = 'enabled' | 'disabled' | 'warning' | 'incompatible' | 'missing';

export type ActivationTarget = {
	pluginId: string;
	installId: string;
	status: ActivationStatus;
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
};

export type ActivationNodeData = {
	kind: ActivationNodeKind;
	eyebrow: string;
	label: string;
	author?: string;
	meta: string;
	status: ActivationStatus;
	statusLabel: string;
	hasWarning?: boolean;
	activeInstallCount?: number;
	totalInstallCount?: number;
	totalPluginCount?: number;
	accent: string;
	hasGitRepository?: boolean;
	hasRemoteRepository?: boolean;
	gitSyncedAt?: string | null;
	dimmed?: boolean;
	searchText?: string;
	pluginIds?: string[];
};

export type ActivationEdgeData = {
	pluginId: string;
	pluginIds: string[];
	installId: string;
	status: ActivationStatus;
	artifactVersion: string | null;
};

export type ActivationNode = Node<ActivationNodeData, ActivationNodeKind>;
export type ActivationEdge = Edge<ActivationEdgeData>;

export const activationStatusLabels: Record<ActivationStatus, string> = {
	enabled: 'Enabled',
	disabled: 'Disabled',
	warning: 'Review',
	incompatible: 'Incompatible',
	missing: 'Missing'
};
