import type { HoudiniDiscoveryResponse } from './types';

export type Revision = {
	repository: string;
	ref: string;
	commit: string;
	directory: string;
	root: string;
	manifest: string;
	files: string[];
	text: string;
	generated: boolean;
	local?: boolean;
};
export type PackageDraft = {
	id: string;
	name: string;
	file: string;
	text: string;
	original: string;
	scopes: string[];
	source?: string;
	sourceText?: string;
	activation?: 'enable' | 'disable';
	revision?: Revision;
	downloadOnly?: boolean;
	remove?: boolean;
	removeVersion?: string;
	starter?: 'upstream' | 'local';
	starterPath?: string;
};
export type FileChange = { path: string; before: string | null; after: string | null };
export type PackageReview = {
	digest: string;
	files: FileChange[];
	checkouts: string[];
	removals: string[];
	warnings: string[];
	evaluated: string[];
};
export type StoredVersion = {
	directory: string;
	repository: string;
	commit: string;
	version: string;
	references: string[];
	clean: boolean;
};
export type PackageSettings = { root: string; automaticCleanup: boolean; locations: string[] };
export type WorkspaceInfo = {
	settings: PackageSettings;
	versions: StoredVersion[];
	canUndo: boolean;
};
export type RevisionChoice = {
	ref: string;
	kind: 'Tag' | 'Branch' | 'Commit';
	sha: string;
	summary?: string;
};
export type SourceRemoval = {
	pluginId: string;
	sourcePath: string;
	mode: 'unlink' | 'archive' | 'disable' | 'recycle';
};
export type WorkspaceRequest =
	| ({ action: 'review-source'; digest?: never } & SourceRemoval)
	| ({ action: 'apply-source'; digest: string } & SourceRemoval)
	| { action: 'refs'; repository: string }
	| { action: 'choose-folder'; initial?: string }
	| { action: 'inventory' }
	| { action: 'info'; light?: boolean }
	| { action: 'undo' }
	| { action: 'settings'; root: string; automaticCleanup: boolean }
	| {
			action: 'revision';
			repository: string;
			ref: string;
			root?: string;
			manifest?: string;
			commit?: string;
			local?: string;
	  }
	| { action: 'review' | 'apply'; drafts: PackageDraft[]; digest?: string };
export type WorkspaceResponse = {
	choices?: RevisionChoice[];
	folder?: string;
	versions?: StoredVersion[];
	info?: WorkspaceInfo;
	review?: PackageReview;
	revision?: Revision;
	discovery?: HoudiniDiscoveryResponse;
	message?: string;
};
export async function workspace(
	request: WorkspaceRequest,
	signal?: AbortSignal
): Promise<WorkspaceResponse> {
	const response = await fetch('/__hpm/houdini/workspace', {
		method: 'POST',
		signal,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request)
	});
	const data = await response.json();
	if (!response.ok) throw Error(data.error || 'Package operation failed.');
	return data;
}
