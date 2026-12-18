import { describe, expect, it } from 'vitest';
import type { ActivationTarget } from '#lib/activation-map/types.ts';
import {
	resolveConfigureMode,
	selectedVersionMatchesTarget,
	type ConfigureModeInput
} from './configure-mode';

const editContext = {
	pluginId: 'github:example/houdini-tools',
	installId: 'install:21.0',
	packageFile: 'houdini-tools.json',
	currentVersion: 'v1.12'
};

const target: ActivationTarget = {
	pluginId: 'github:example/houdini-tools',
	installId: 'install:21.0',
	status: 'enabled',
	artifactVersion: 'v1.12',
	resolvedVersion: 'v1.12',
	resolvedCommit: 'a1b2c3d4e5f6',
	payloadPath: 'C:/Users/test/Documents/HPM/plugins/houdini-tools/versions/a1b2c3d-v1.12',
	hpmMetadataSource: 'git',
	packageFile: 'houdini-tools.json',
	packagePath: 'C:/Users/test/Documents/houdini21.0/packages/houdini-tools.json',
	sourcePaths: ['C:/Users/test/Documents/HPM/plugins/houdini-tools/versions/a1b2c3d-v1.12'],
	origin: 'user',
	note: ''
};

function input(overrides: Partial<ConfigureModeInput> = {}): ConfigureModeInput {
	return {
		currentMode: 'edit',
		editContext,
		pluginId: 'github:example/houdini-tools',
		packageFile: 'houdini-tools.json',
		selectedVersion: 'v1.12',
		destinationKind: 'existing',
		destinationPath: target.payloadPath!,
		destinationExists: true,
		hpmDestination: 'C:/Users/test/Documents/HPM/plugins/houdini-tools',
		selectedInstallIds: ['install:21.0'],
		targets: [target],
		...overrides
	};
}

describe('configure mode resolver', () => {
	it('uses install mode without an edit context', () => {
		expect(resolveConfigureMode(input({ editContext: null, selectedInstallIds: [] })).mode).toBe(
			'install'
		);
	});

	it('preserves the current mode while destination evidence is pending', () => {
		expect(resolveConfigureMode(input({ destinationExists: null, currentMode: 'edit' })).mode).toBe(
			'edit'
		);
		expect(
			resolveConfigureMode(input({ destinationExists: null, currentMode: 'install' })).mode
		).toBe('install');
	});

	it('uses install mode for a missing destination', () => {
		const decision = resolveConfigureMode(input({ destinationExists: false }));
		expect(decision).toMatchObject({
			mode: 'install',
			reason: 'missing-destination',
			pending: false
		});
	});

	it('uses install mode for a missing HPM destination', () => {
		const decision = resolveConfigureMode(
			input({
				destinationKind: 'hpm',
				destinationPath: 'C:/Users/test/Documents/HPM/plugins/houdini-tools',
				destinationExists: false
			})
		);
		expect(decision).toMatchObject({
			mode: 'install',
			reason: 'missing-destination'
		});
	});

	it('uses edit mode for an exact existing target and matching tag', () => {
		const decision = resolveConfigureMode(input());
		expect(decision).toMatchObject({
			mode: 'edit',
			reason: 'matching-target',
			pending: false,
			effectiveDestination: target.payloadPath
		});
	});

	it('uses install mode when the selected tag differs from the target', () => {
		const decision = resolveConfigureMode(input({ selectedVersion: 'v1.9.0' }));
		expect(decision).toMatchObject({
			mode: 'install',
			reason: 'version-mismatch'
		});
	});

	it('matches short commit identities', () => {
		expect(selectedVersionMatchesTarget('a1b2c3d', target)).toBe(true);
		expect(selectedVersionMatchesTarget('b7e8f90', target)).toBe(false);
	});

	it('uses edit mode for an exact payload under the HPM root', () => {
		const decision = resolveConfigureMode(
			input({
				destinationKind: 'hpm',
				destinationPath: 'C:/Users/test/Documents/HPM/plugins/houdini-tools'
			})
		);
		expect(decision).toMatchObject({
			mode: 'edit',
			reason: 'matching-target',
			effectiveDestination: target.payloadPath
		});
	});

	it('uses install mode for an existing HPM root with no target payload', () => {
		const decision = resolveConfigureMode(
			input({
				destinationKind: 'hpm',
				destinationPath: 'C:/Users/test/Documents/HPM/plugins/houdini-tools',
				targets: []
			})
		);
		expect(decision).toMatchObject({
			mode: 'install',
			reason: 'no-matching-target'
		});
	});

	it('uses install mode for a custom path that is not the target source', () => {
		const decision = resolveConfigureMode(
			input({
				destinationKind: 'custom',
				destinationPath: 'C:/plugins/other-location',
				destinationExists: true
			})
		);
		expect(decision).toMatchObject({
			mode: 'install',
			reason: 'no-matching-target'
		});
	});

	it('uses edit mode from install mode for a selected target with an existing matching path and version', () => {
		const decision = resolveConfigureMode(
			input({
				currentMode: 'install',
				editContext: null,
				selectedInstallIds: ['install:21.0']
			})
		);
		expect(decision).toMatchObject({
			mode: 'edit',
			reason: 'matching-target',
			effectiveDestination: target.payloadPath
		});
	});

	it('uses edit mode for an existing custom path that exactly matches the target payload', () => {
		const decision = resolveConfigureMode(
			input({
				destinationKind: 'custom',
				destinationPath: target.payloadPath!,
				destinationExists: true
			})
		);
		expect(decision).toMatchObject({
			mode: 'edit',
			reason: 'matching-target',
			effectiveDestination: target.payloadPath
		});
	});

	it('does not match another Houdini install target', () => {
		const otherTarget: ActivationTarget = {
			...target,
			installId: 'install:20.5'
		};
		const decision = resolveConfigureMode(input({ targets: [otherTarget] }));
		expect(decision).toMatchObject({
			mode: 'install',
			reason: 'no-matching-target'
		});
	});
});
