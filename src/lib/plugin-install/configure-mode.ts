import type { ActivationTarget } from '#lib/activation-map/types.ts';
import type { ConfigureDialogEditContext } from './types';

export type ConfigureDestinationKind = 'hpm' | 'discovered' | 'existing' | 'custom';

export type ConfigureModeReason =
	| 'no-edit-context'
	| 'pending-destination'
	| 'missing-destination'
	| 'no-matching-target'
	| 'version-mismatch'
	| 'matching-target';

export type ConfigureModeDecision = {
	mode: 'install' | 'edit';
	reason: ConfigureModeReason;
	pending: boolean;
	effectiveDestination: string;
	target?: ActivationTarget;
};

export type ConfigureModeInput = {
	currentMode: 'install' | 'edit';
	editContext?: ConfigureDialogEditContext | null;
	pluginId: string;
	packageFile: string;
	selectedVersion: string;
	destinationKind: ConfigureDestinationKind;
	destinationPath: string;
	destinationExists: boolean | null;
	hpmDestination: string;
	selectedInstallIds: readonly string[];
	targets: readonly ActivationTarget[];
};

export function normalizeConfigurePath(value: string): string {
	return value.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
}

function normalizeTag(value: string): string {
	const trimmed = value.trim();
	return /^v\d/i.test(trimmed) ? trimmed.slice(1).toLowerCase() : trimmed.toLowerCase();
}

export function selectedVersionMatchesTarget(
	selectedVersion: string,
	target: ActivationTarget
): boolean {
	const selected = selectedVersion.trim();
	if (!selected) return false;

	const commitMatch = /^[0-9a-f]{7,64}$/i.test(selected);
	if (commitMatch) {
		const resolvedCommit = target.resolvedCommit?.trim();
		if (!resolvedCommit) return false;
		return resolvedCommit.toLowerCase().startsWith(selected.toLowerCase());
	}

	const candidates = [target.artifactVersion, target.resolvedVersion].filter(
		(value): value is string => typeof value === 'string' && Boolean(value.trim())
	);
	return candidates.some((candidate) => normalizeTag(candidate) === normalizeTag(selected));
}

function pathContainsPath(root: string, candidate: string): boolean {
	const normalizedRoot = normalizeConfigurePath(root);
	const normalizedCandidate = normalizeConfigurePath(candidate);
	return (
		normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(`${normalizedRoot}/`)
	);
}

function targetPaths(target: ActivationTarget): string[] {
	return [
		...(target.payloadPath ? [target.payloadPath] : []),
		...(target.sourcePaths ?? [])
	].filter(Boolean);
}

function findMatchingTarget(input: ConfigureModeInput): ActivationTarget | undefined {
	const editContext = input.editContext;
	if (editContext) {
		return input.targets.find(
			(target) =>
				target.pluginId === editContext.pluginId &&
				target.installId === editContext.installId &&
				target.packageFile === editContext.packageFile
		);
	}
	const installIds = new Set(input.selectedInstallIds);
	return input.targets.find(
		(target) =>
			target.pluginId === input.pluginId &&
			target.packageFile === input.packageFile &&
			installIds.has(target.installId)
	);
}

export function resolveConfigureMode(input: ConfigureModeInput): ConfigureModeDecision {
	const destinationPath = input.destinationPath.trim();
	const fallbackDestination = destinationPath || input.hpmDestination;

	if (input.destinationExists === null) {
		return {
			mode: input.currentMode,
			reason: 'pending-destination',
			pending: true,
			effectiveDestination: fallbackDestination
		};
	}

	if (!input.destinationExists) {
		return {
			mode: 'install',
			reason: 'missing-destination',
			pending: false,
			effectiveDestination: fallbackDestination
		};
	}

	const target = findMatchingTarget(input);
	if (!target) {
		return {
			mode: 'install',
			reason: 'no-matching-target',
			pending: false,
			effectiveDestination: fallbackDestination
		};
	}

	if (!selectedVersionMatchesTarget(input.selectedVersion, target)) {
		return {
			mode: 'install',
			reason: 'version-mismatch',
			pending: false,
			effectiveDestination: fallbackDestination,
			target
		};
	}

	const exactPaths = targetPaths(target);
	let effectiveDestination: string | undefined;

	if (input.destinationKind === 'hpm') {
		effectiveDestination = exactPaths.find(
			(targetPath) =>
				pathContainsPath(input.hpmDestination, targetPath) &&
				normalizeConfigurePath(targetPath) !== normalizeConfigurePath(input.hpmDestination)
		);
	} else {
		const normalizedDestination = normalizeConfigurePath(destinationPath);
		effectiveDestination = exactPaths.find(
			(targetPath) => normalizeConfigurePath(targetPath) === normalizedDestination
		);
	}

	if (!effectiveDestination) {
		return {
			mode: 'install',
			reason: 'no-matching-target',
			pending: false,
			effectiveDestination: fallbackDestination,
			target
		};
	}

	return {
		mode: 'edit',
		reason: 'matching-target',
		pending: false,
		effectiveDestination,
		target
	};
}
