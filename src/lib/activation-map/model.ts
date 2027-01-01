import { hconfigFilters } from '../settings/hconfig-settings.svelte';
import { conditionMatches } from '../houdini/activation';
import { Position } from '@xyflow/svelte';
import {
	activationStatusLabels,
	type ActivationEdge,
	type ActivationNode,
	type ActivationStatus,
	type ActivationTarget,
	type HoudiniInstall,
	type PluginRecord
} from './types';
import { isTargetIssue } from '../houdini/known-issues';

export { isTargetIssue } from '../houdini/known-issues';

const statusColors: Record<ActivationStatus, string> = {
	enabled: '#777',
	disabled: '#4f8f9c',
	warning: '#d39b38',
	incompatible: '#df6d58',
	missing: '#ad7769'
};

const pluginAccents = ['#ef795f', '#4da7a1', '#d3a43d', '#8296e8', '#b77dd1'];
export const OFFICIAL_NODE_ID = 'official:sidefx';

const nodeWidth = 256;
const nodeHeight = 104;
const gridColumnGap = 36;
const gridRowGap = 22;
const gridOriginY = 48;
const pluginGridOriginX = 70;
const pluginGridTargetAspectRatio = 1.4;

function gridColumnCount(itemCount: number) {
	if (itemCount <= 1) return 1;

	let bestColumns = 1;
	let smallestDifference = Number.POSITIVE_INFINITY;
	for (let columns = 1; columns <= itemCount; columns += 1) {
		const rows = Math.ceil(itemCount / columns);
		const width = columns * nodeWidth + (columns - 1) * gridColumnGap;
		const height = rows * nodeHeight + (rows - 1) * gridRowGap;
		const difference = Math.abs(Math.log(width / height / pluginGridTargetAspectRatio));

		if (difference < smallestDifference) {
			bestColumns = columns;
			smallestDifference = difference;
		}
	}

	return bestColumns;
}

function gridPosition(index: number, originX: number, columns: number) {
	const column = index % columns;
	const row = Math.floor(index / columns);

	return {
		x: originX + column * (nodeWidth + gridColumnGap),
		y: gridOriginY + row * (nodeHeight + gridRowGap)
	};
}

function ignoreWarning(
	message: string,
	installs: HoudiniInstall[],
	filters: typeof hconfigFilters
) {
	if (filters.ocio && /ocio is already loaded/i.test(message)) return true;
	if (filters.labs && /^SideFXLabs(?:\d+(?:\.\d+)*)? is marked as disabled\.?$/i.test(message))
		return true;
	if (!filters.versions || !installs.length) return false;
	const rule =
		/^The recommended package (.+?) for .+ is either missing, disabled or invalid\.$/.exec(
			message
		)?.[1];
	if (
		!rule ||
		!rule.includes('houdini_version') ||
		rule.replace(/\bhoudini_version\b|\band\b|\bor\b/g, '').match(/[a-z_]/i)
	)
		return false;
	// An unknown expression or build must keep the warning visible.
	return installs.every(
		(i) => conditionMatches(rule, { houdini_version: i.version + '.' + i.build }) === false
	);
}
export function hconfigIssue(line: string) {
	const match = /^\s*(warning|error|fatal)\b\s*:?\s*(.*)$/i.exec(line);
	if (!match) return;
	const kind = match[1].toLowerCase() === 'warning' ? ('warning' as const) : ('error' as const);
	return { kind, message: match[2].trim() || match[1] };
}
export function hconfigReport(
	output: string,
	installs: HoudiniInstall[],
	filters = hconfigFilters
) {
	const highlighted = new Map<number, string>();
	const grouped = new Map<
		string,
		{ kind: 'warning' | 'error'; message: string; count: number; line: number }
	>();
	let warnings = 0,
		errors = 0,
		hidden = 0;
	output.split(/\r?\n/).forEach((line, index) => {
		const issue = hconfigIssue(line);
		if (!issue) return;
		if (issue.kind === 'warning') {
			if (ignoreWarning(issue.message, installs, filters)) {
				highlighted.set(index, '');
				hidden++;
				return;
			}
			warnings++;
		} else errors++;
		highlighted.set(index, issue.kind);
		const key = issue.kind + ':' + issue.message;
		const previous = grouped.get(key);
		if (previous) previous.count++;
		else grouped.set(key, { ...issue, count: 1, line: index });
	});
	return { warnings, errors, hidden, highlighted, issues: [...grouped.values()] };
}
export function hconfigCounts(
	install: HoudiniInstall,
	output = install.hconfigOutput,
	installs: HoudiniInstall[] = [install],
	filters = hconfigFilters
) {
	const raw =
		output ??
		install.diagnostics
			.filter((line) => !line.startsWith('One or more package JSON files'))
			.join('\n');
	const { warnings, errors } = hconfigReport(raw, installs, filters);
	return { warnings, errors: Math.max(errors, install.health === 'error' ? 1 : 0) };
}
function hconfigWarning(install: HoudiniInstall, installs: HoudiniInstall[]) {
	const counts = hconfigCounts(install, undefined, installs);
	return counts.errors > 0 || counts.warnings > 0;
}
export function isOfficialPlugin(plugin: PluginRecord): boolean {
	return plugin.origin === 'install' || plugin.origin === 'site';
}

export function createActivationGraph(
	plugins: PluginRecord[],
	installs: HoudiniInstall[],
	targets: ActivationTarget[]
): { nodes: ActivationNode[]; edges: ActivationEdge[] } {
	const userPlugins = plugins.filter((plugin) => !isOfficialPlugin(plugin));
	const officialPlugins = plugins.filter(isOfficialPlugin);
	const officialPluginIds = officialPlugins.map((plugin) => plugin.id);
	const officialTargets = targets.filter((target) => officialPluginIds.includes(target.pluginId));
	const pluginGridColumns = gridColumnCount(userPlugins.length + (officialPlugins.length ? 1 : 0));
	const installGridOriginX =
		pluginGridOriginX +
		pluginGridColumns * nodeWidth +
		(pluginGridColumns - 1) * gridColumnGap +
		70;
	const nodes: ActivationNode[] = [
		...userPlugins.map((plugin, index) => {
			const pluginTargets = targets.filter((target) => target.pluginId === plugin.id);
			const activeCount = new Set(
				pluginTargets.filter((t) => t.enabled ?? t.status === 'enabled').map((t) => t.installId)
			).size;
			const versionLabel =
				plugin.installedVersions && plugin.installedVersions.length > 1
					? `${plugin.installedVersions.length} versions`
					: plugin.version;
			const attention = pluginTargets.some(isTargetIssue);
			const hasGitRepository =
				plugin.versionSource === 'git' ||
				Boolean(
					plugin.gitRef ||
					plugin.gitCommit ||
					plugin.gitTag ||
					plugin.gitBranch ||
					plugin.sources?.some((source) => source.versionSource === 'git')
				);
			const hasRemoteRepository =
				Boolean(plugin.repositoryUrl) ||
				Boolean(plugin.sources?.some((source) => source.repositoryUrl));

			return {
				id: `plugin:${plugin.id}`,
				type: 'plugin' as const,
				position: gridPosition(index, pluginGridOriginX, pluginGridColumns),
				sourcePosition: Position.Right,
				width: 256,
				height: 104,
				data: {
					kind: 'plugin' as const,
					eyebrow: plugin.origin === 'user' ? 'User package' : 'Package config',
					label: plugin.name,
					meta: versionLabel,
					status: attention ? ('warning' as const) : ('enabled' as const),
					statusLabel: installs.length
						? `${activeCount} / ${installs.length} installs`
						: 'No detected installs',
					hasWarning: attention,
					activeInstallCount: activeCount,
					accent: pluginAccents[index % pluginAccents.length],
					hasGitRepository,
					hasRemoteRepository,
					gitSyncedAt: plugin.gitSyncedAt ?? null,
					searchText: `${plugin.name} ${plugin.version} ${plugin.source} ${plugin.tags.join(' ')}`
				}
			};
		}),
		...(officialPlugins.length
			? [
					{
						id: OFFICIAL_NODE_ID,
						type: 'official' as const,
						position: gridPosition(userPlugins.length, pluginGridOriginX, pluginGridColumns),
						sourcePosition: Position.Right,
						width: 256,
						height: 104,
						data: {
							kind: 'official' as const,
							eyebrow: 'SideFX packages',
							label: 'SideFX packages',
							meta: '',
							status: aggregateStatus(officialTargets),
							statusLabel: `${officialPlugins.length} package configs`,
							totalPluginCount: officialPlugins.length,
							accent: '#7a8c8b',
							searchText: `official sidefx houdini ${officialPlugins.map((plugin) => plugin.name).join(' ')}`,
							pluginIds: officialPluginIds
						}
					}
				]
			: []),
		...installs.map((install, index) => {
			const userPackageCount = targets.filter(
				(target) =>
					target.installId === install.id &&
					target.status !== 'missing' &&
					!officialPluginIds.includes(target.pluginId)
			).length;
			const hasWarning =
				install.health !== 'ready' ||
				hconfigWarning(install, installs) ||
				targets.some(
					(t) =>
						t.installId === install.id &&
						!!t.packagePath &&
						(isTargetIssue(t) ||
							t.issues?.length ||
							t.status === 'warning' ||
							t.status === 'incompatible')
				);
			const status: ActivationStatus = hasWarning ? 'warning' : 'enabled';
			const statusLabel =
				install.health === 'error'
					? 'hconfig unavailable'
					: install.health === 'warning'
						? `${userPackageCount} package configs / review`
						: `${userPackageCount} package configs`;

			return {
				id: install.id,
				type: 'install' as const,
				position: gridPosition(index, installGridOriginX, 1),
				targetPosition: Position.Left,
				width: 256,
				height: 104,
				data: {
					kind: 'install' as const,
					eyebrow: 'Houdini install',
					label: install.label,
					meta: `Build ${install.build}`,
					status,
					statusLabel,
					hasWarning,
					totalPluginCount: userPackageCount,
					accent: '#334447',
					searchText: `${install.label} ${install.version} ${install.build} ${install.platform} ${install.hfs}`
				}
			};
		})
	];

	const userEdges: ActivationEdge[] = targets
		.filter((target) => !officialPluginIds.includes(target.pluginId) && target.status !== 'missing')
		.map((target) => ({
			id: [target.pluginId, target.installId, target.packagePath].join('->'),
			source: `plugin:${target.pluginId}`,
			target: target.installId,
			type: 'smoothstep',
			data: {
				pluginId: target.pluginId,
				pluginIds: [target.pluginId],
				installId: target.installId,
				status: target.status,
				artifactVersion: target.artifactVersion
			},
			style: `stroke: ${statusColors[target.status]}; stroke-width: 2;${target.status === 'disabled' ? ' stroke-dasharray: 6 5;' : ''}`
		}));
	const officialEdges: ActivationEdge[] = installs.flatMap((install) => {
		const installTargets = officialTargets.filter(
			(target) => target.installId === install.id && target.status !== 'missing'
		);
		if (!installTargets.length) return [];

		const status = aggregateStatus(installTargets);
		return [
			{
				id: `${OFFICIAL_NODE_ID}->${install.id}`,
				source: OFFICIAL_NODE_ID,
				target: install.id,
				type: 'smoothstep',
				data: {
					pluginId: OFFICIAL_NODE_ID,
					pluginIds: officialPluginIds,
					installId: install.id,
					status,
					artifactVersion: null
				},
				style: `stroke: ${statusColors[status]}; stroke-width: 2;${status === 'disabled' ? ' stroke-dasharray: 6 5;' : ''}`
			}
		];
	});

	return { nodes, edges: [...userEdges, ...officialEdges] };
}

function aggregateStatus(targets: ActivationTarget[]): ActivationStatus {
	if (targets.some((target) => target.status === 'incompatible')) return 'incompatible';
	if (targets.some((target) => target.status === 'warning')) return 'warning';
	if (targets.some((target) => target.status === 'disabled')) {
		return targets.every((target) => target.status === 'disabled') ? 'disabled' : 'warning';
	}
	return 'enabled';
}

export function targetFor(
	targets: ActivationTarget[],
	pluginId: string,
	installId: string
): ActivationTarget | undefined {
	return targets.find((target) => target.pluginId === pluginId && target.installId === installId);
}

export function statusLabel(status: ActivationStatus): string {
	return activationStatusLabels[status];
}
