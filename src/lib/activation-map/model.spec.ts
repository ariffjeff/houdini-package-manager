import { describe, expect, it } from 'vitest';
import { hconfigCounts, createActivationGraph, isTargetIssue, OFFICIAL_NODE_ID } from './model';
import type { ActivationTarget, HoudiniInstall, PluginRecord } from './types';

const install: HoudiniInstall = {
	id: 'install:test',
	label: 'Houdini 21.0',
	version: '21.0',
	build: '455',
	platform: 'Windows',
	architecture: 'x86_64',
	role: 'Detected by hconfig',
	hfs: 'C:/Houdini',
	hconfig: 'C:/Houdini/bin/hconfig.exe',
	userPreferences: 'C:/Users/test/Documents/houdini21.0',
	packageDirectory: 'C:/Users/test/Documents/houdini21.0/packages',
	packageRoots: [],
	packageCount: 3,
	packageFiles: ['MOPS.json', 'apex.json', 'kinefx.json'],
	houdiniPath: [],
	variables: {},
	health: 'ready',
	diagnostics: [],
	scannedAt: '2026-09-07T00:00:00.000Z'
};

function plugin(id: string, name: string, origin: PluginRecord['origin']): PluginRecord {
	return {
		id,
		name,
		author: id === 'package:custom' ? 'AJ' : undefined,
		description: `${name} package`,
		version: 'Unversioned',
		license: 'Not declared',
		source: 'C:/packages',
		tags: ['hconfig', origin],
		packageFile: `${name}.json`,
		packagePath: `C:/packages/${name}.json`,
		origin,
		valid: true
	};
}

function target(
	pluginId: string,
	status: ActivationTarget['status'] = 'enabled'
): ActivationTarget {
	return {
		pluginId,
		installId: install.id,
		status,
		artifactVersion: null,
		packageFile: `${pluginId}.json`,
		packagePath: `C:/packages/${pluginId}.json`,
		origin: pluginId === 'package:custom' ? 'user' : 'install',
		note: ''
	};
}

describe('activation graph model', () => {
	it('does not treat an untargeted install as a plugin issue', () => {
		expect(
			isTargetIssue({
				...target('package:custom', 'missing'),
				packagePath: null
			})
		).toBe(false);
		expect(isTargetIssue(target('package:custom', 'missing'))).toBe(true);
	});

	it('keeps user packages individual and groups official packages', () => {
		const graph = createActivationGraph(
			[
				plugin('package:custom', 'Custom Tool', 'user'),
				plugin('package:apex', 'Apex', 'install'),
				plugin('package:kinefx', 'KineFX', 'site')
			],
			[install],
			[target('package:custom'), target('package:apex'), target('package:kinefx')]
		);

		expect(graph.nodes.map((node) => node.id)).toEqual([
			'plugin:package:custom',
			OFFICIAL_NODE_ID,
			install.id
		]);
		expect(graph.nodes.find((node) => node.id === OFFICIAL_NODE_ID)?.data).toMatchObject({
			kind: 'official',
			label: 'SideFX packages',
			pluginIds: ['package:apex', 'package:kinefx']
		});
		expect(graph.nodes.find((node) => node.id === 'plugin:package:custom')?.data.meta).toBe(
			'Unversioned'
		);
		expect(graph.nodes.find((node) => node.id === install.id)?.data).toMatchObject({
			statusLabel: '1 package configs',
			totalPluginCount: 1
		});
		expect(graph.edges).toHaveLength(2);
		const officialEdge = graph.edges.find((edge) => edge.source === OFFICIAL_NODE_ID);
		expect(officialEdge).toBeDefined();
		expect(officialEdge?.data?.pluginIds).toEqual(['package:apex', 'package:kinefx']);
	});

	it('marks user plugin nodes with warning targets', () => {
		const graph = createActivationGraph(
			[
				plugin('package:warning', 'Warning Tool', 'user'),
				plugin('package:clean', 'Clean Tool', 'user')
			],
			[install],
			[
				{
					...target('package:warning', 'enabled'),
					usesLegacyPath: true
				},
				target('package:clean', 'enabled')
			]
		);

		expect(graph.nodes.find((node) => node.id === 'plugin:package:warning')?.data).toMatchObject({
			status: 'warning',
			hasWarning: true
		});
		expect(graph.nodes.find((node) => node.id === 'plugin:package:clean')?.data).toMatchObject({
			status: 'enabled',
			hasWarning: false
		});
	});
});

it('warns on Houdini diagnostics or broken configs while ignoring normal verbose logs', () => {
	const node = (diagnostics: string[], targets: ActivationTarget[] = []) =>
		createActivationGraph(
			[plugin('package:custom', 'Custom', 'user')],
			[{ ...install, diagnostics }],
			targets
		).nodes.find((n) => n.id === install.id)?.data;
	expect(node(['= = = Houdini Package log = = =\\nProcessing: MOPS.json'])?.hasWarning).toBe(false);
	expect(node(['WARNING: missing dependency'])?.hasWarning).toBe(true);
	expect(node([], [target('package:custom', 'missing')])?.hasWarning).toBe(true);
});

it('counts hconfig warnings and errors once even when stderr repeats the log', () => {
	const log =
		'WARNING: path missing\n    Warning: duplicate\nERROR: invalid\nFATAL: failed\nNo errors';
	expect(hconfigCounts({ ...install, hconfigOutput: log, diagnostics: [log] })).toEqual({
		warnings: 2,
		hidden: 0,
		errors: 2
	});
	expect(hconfigCounts({ ...install, health: 'error' })).toEqual({
		warnings: 0,
		errors: 1,
		hidden: 0
	});
});

it('filters version recommendations regardless of installed builds and preserves unrelated messages', () => {
	const recommended = (rule: string) =>
		'WARNING: The recommended package ' +
		rule +
		' for qLib-v0.2.295 is either missing, disabled or invalid.';
	const log = [
		'WARNING: OCIO is already loaded in Houdini.',
		'WARNING: SideFXLabs20.5 is marked as disabled.',
		'WARNING: MOPS is marked as disabled.',
		recommended("houdini_version >= '22.0.501'"),
		recommended("houdini_version >= '17.5.321'"),
		recommended("houdini_version >= 'invalid'"),
		recommended('MOPS'),
		'ERROR: ocio is already loaded',
		'ERROR: unknown identifier hpm',
		'WARNING: Unsupported value xyz',
		'WARNING: var XYZ overwritten with value',
		'FATAL: unknown identifier fatal'
	].join('\r\n');
	expect(hconfigCounts(install, log)).toEqual({ warnings: 3, hidden: 7, errors: 2 });
	expect(hconfigCounts({ ...install, version: '22.0', build: '501' }, log)).toEqual({
		warnings: 3,
		hidden: 7,
		errors: 2
	});
	expect(
		hconfigCounts(install, log, {
			ocio: false,
			versions: false,
			labs: false,
			unknownIdentifier: false,
			unsupportedValue: false,
			overwritten: false
		})
	).toEqual({ warnings: 9, errors: 3, hidden: 0 });
	expect(
		createActivationGraph(
			[],
			[{ ...install, hconfigOutput: 'WARNING: SideFXLabs20.5 is marked as disabled.' }],
			[]
		).nodes[0].data.hasWarning
	).toBe(false);
});
