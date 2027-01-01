import type { PluginRecord, PluginSource } from '#lib/houdini/types.ts';

import type { ActivationTarget, HoudiniInstall } from './types';

export type PluginDetailActionState = 'idle' | 'working' | 'success' | 'error';

export type PluginTargetGroup = {
	representativeInstall: HoudiniInstall;
	target: ActivationTarget;
	installs: HoudiniInstall[];
};

export type PluginDetailAction =
	| {
			action: 'remove-source';
			mode: 'unlink' | 'archive' | 'disable' | 'recycle';
			sourcePath: string;
			pluginId?: string;
	  }
	| {
			action: 'open-config' | 'open-package-folder';
			installId: string;
			packagePath?: string;
			pluginId?: string;
	  }
	| { action: 'open-source'; sourcePath: string; pluginId?: string }
	| {
			action: 'set-enabled';
			installId: string;
			packagePath?: string;
			enabled: boolean;
			pluginId?: string;
	  };

export function createPluginTargetGroups(
	plugin: PluginRecord,
	installs: HoudiniInstall[],
	targets: ActivationTarget[]
): PluginTargetGroup[] {
	const groups: PluginTargetGroup[] = [];
	for (const install of installs) {
		for (const target of targets.filter(
			(t) => t.pluginId === plugin.id && t.installId === install.id
		)) {
			if (!target?.packagePath) continue;

			const existing = groups.find(
				(group) =>
					group.representativeInstall.version === install.version &&
					group.target.packagePath === target.packagePath &&
					group.target.status === target.status &&
					JSON.stringify(group.target.issues) === JSON.stringify(target.issues) &&
					group.target.loadState === target.loadState &&
					JSON.stringify(group.target.effectivePaths) === JSON.stringify(target.effectivePaths) &&
					JSON.stringify(group.target.sourcePaths) === JSON.stringify(target.sourcePaths) &&
					group.target.artifactVersion === target.artifactVersion
			);
			if (existing) {
				existing.installs.push(install);
				continue;
			}

			groups.push({
				representativeInstall: install,
				target,
				installs: [install]
			});
		}
	}
	return groups;
}

export function targetSeries(groups: PluginTargetGroup[]) {
	const series = new Map<string, Map<string, PluginTargetGroup[]>>();
	for (const group of groups) {
		const { version } = group.representativeInstall;
		const file = group.target.packagePath;
		if (!file) continue;
		const files = series.get(version) ?? new Map<string, PluginTargetGroup[]>();
		const variants = files.get(file) ?? [];
		variants.push(group);
		files.set(file, variants);
		series.set(version, files);
	}
	return Array.from(series, ([version, files]) => ({
		version,
		configs: Array.from(files.values())
	}));
}
export function installBuildLabels(installs: HoudiniInstall[]): string[] {
	return [...new Set(installs.map((install) => install.build))];
}

export function compactPath(value: string): string {
	const segments = value.split(/[\\/]+/).filter(Boolean);
	if (segments.length <= 3) return value;

	const separator = value.includes('\\') ? '\\' : '/';
	const prefix = /^[A-Za-z]:[\\/]/.test(value) ? `${segments[0]}${separator}` : '';
	const tail = segments.slice(-2).join(separator);
	return `${prefix}...${separator}${tail}`;
}

export function installedVersionLabel(plugin: PluginRecord): string {
	const installedVersions = plugin.installedVersions ?? [];
	if (installedVersions.length > 1) return `${installedVersions.length} versions installed`;
	if (installedVersions.length === 1) return installedVersions[0];
	return 'No version';
}

export function availablePluginUpdates(
	plugin: Pick<PluginRecord, 'availableVersions' | 'installedVersions' | 'gitRef' | 'version'>
): string[] {
	const availableVersions = plugin.availableVersions ?? [];
	if (!availableVersions.length) return [];

	const currentTag = gitDescribeTag(plugin.gitRef ?? plugin.version);
	if (currentTag) {
		return availableVersions.filter((version) => compareVersionLabels(version, currentTag) > 0);
	}

	const installedVersions = new Set(plugin.installedVersions ?? []);
	return availableVersions.filter((version) => !installedVersions.has(version));
}

export function isGitTagVersion(version: string): boolean {
	const cleanVersion = version.replace(/-dirty$/, '');
	return !/^[0-9a-f]{7,40}$/i.test(cleanVersion) && !/^.+-\d+-g[0-9a-f]+$/i.test(cleanVersion);
}

export function githubTagUrl(
	repositoryUrl: string | null | undefined,
	version: string | null
): string | null {
	if (!repositoryUrl?.trim() || !version?.trim() || !isGitTagVersion(version)) return null;
	const normalizedRepository = repositoryUrl
		.trim()
		.replace(/\/+$/, '')
		.replace(/\.git$/i, '');
	return `${normalizedRepository}/releases/tag/${encodeURIComponent(version)}`;
}

export function gitCommitOption(plugin: Pick<PluginRecord, 'gitRef' | 'gitCommit'>) {
	if (!plugin.gitCommit || !plugin.gitRef || isGitTagVersion(plugin.gitRef)) return null;

	return {
		value: plugin.gitCommit,
		label: plugin.gitRef,
		kind: 'commit' as const
	};
}

function gitDescribeTag(ref: string | undefined): string | null {
	if (!ref) return null;

	const cleanRef = ref.replace(/-dirty$/, '');
	const describedTag = cleanRef.match(/^(.+)-(\d+)-g[0-9a-f]+$/i)?.[1];
	if (describedTag) return describedTag;
	if (/^[0-9a-f]{7,40}$/i.test(cleanRef) || cleanRef === 'git') return null;
	return cleanRef;
}

export function compareVersionLabels(left: string, right: string): number {
	const leftTokens = left.match(/\d+|\D+/g) ?? [left];
	const rightTokens = right.match(/\d+|\D+/g) ?? [right];

	for (let index = 0; index < Math.max(leftTokens.length, rightTokens.length); index += 1) {
		const leftToken = leftTokens[index];
		const rightToken = rightTokens[index];
		if (leftToken === undefined) return -1;
		if (rightToken === undefined) return 1;

		const leftNumber = /^\d+$/.test(leftToken) ? Number(leftToken) : null;
		const rightNumber = /^\d+$/.test(rightToken) ? Number(rightToken) : null;
		if (leftNumber !== null && rightNumber !== null) {
			if (leftNumber !== rightNumber) return leftNumber - rightNumber;
			continue;
		}

		const comparison = leftToken.localeCompare(rightToken);
		if (comparison) return comparison;
	}

	return 0;
}

export function sortAndMarkLatestVersionOptions<
	T extends {
		value: string;
		label?: string;
		kind: 'tag' | 'commit';
		isLatest?: boolean;
		isInstalled?: boolean;
	}
>(options: T[]): T[] {
	const tags = options
		.filter((option) => option.kind === 'tag')
		.sort((left, right) =>
			compareVersionLabels(right.label ?? right.value, left.label ?? left.value)
		);
	const commits = options
		.filter((option) => option.kind === 'commit')
		.sort((left, right) => {
			const leftDefault = /^(main|master)$/i.test(left.value);
			const rightDefault = /^(main|master)$/i.test(right.value);
			if (leftDefault !== rightDefault) return leftDefault ? -1 : 1;
			return compareVersionLabels(right.label ?? right.value, left.label ?? left.value);
		});
	const ordered = tags.length ? [...tags, ...commits] : commits;

	return ordered.map((option, index) => ({
		...option,
		isLatest: tags.length ? index === 0 : commits.length > 0 && index === 0
	}));
}

function sourceKey(path: string) {
	const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '');
	return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized;
}
// One checkout can contribute several hpath entries. Separate clones at the
// same tag remain independently manageable.
export function localSourceCards(sources: PluginSource[], groups: PluginTargetGroup[]) {
	const cards = new Map<string, { source: PluginSource; paths: Set<string> }>();
	for (const source of sources) {
		if (!source.exists) continue;
		const root = source.checkoutRoot || source.path;
		const key = sourceKey(root);
		const card = cards.get(key) ?? { source: { ...source, path: root }, paths: new Set<string>() };
		card.paths.add(sourceKey(source.path));
		cards.set(key, card);
	}

	for (const { target } of groups) {
		const stale = target.stalePaths ?? [];
		for (const p of stale) {
			const root = stale.find((r) => sourceKey(p).startsWith(sourceKey(r) + '/')) ?? p;
			const key = sourceKey(root);
			const card = cards.get(key) ?? {
				source: {
					path: root,
					version: target.resolvedVersion ?? null,
					versionSource: 'package' as const,
					exists: false
				},
				paths: new Set<string>()
			};
			card.paths.add(sourceKey(p));
			cards.set(key, card);
		}
	}
	return Array.from(cards.values(), ({ source, paths }) => ({
		source,
		configs: groups
			.filter(({ target }) =>
				[...(target.sourcePaths ?? []), ...(target.stalePaths ?? [])].some((p) =>
					paths.has(sourceKey(p))
				)
			)
			.map((group) => ({
				...group,
				inSearchPath: group.target.effectivePaths?.some((p) => paths.has(sourceKey(p)))
			}))
	}));
}
