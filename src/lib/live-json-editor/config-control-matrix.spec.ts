import { describe, expect, it } from 'vitest';
import {
	applyPackageConfigFixes,
	findPathAliasConflict,
	findPathAliasLocationIssue
} from '#lib/houdini/package-config-fixes.ts';
import {
	fixBasicJsonSyntax,
	inspectPackageConfig
} from '#lib/houdini/package-ingester.ts';
import { isHoudiniPredefinedVariable } from '#lib/houdini/predefined-variables.ts';
import {
	correctedConfigText,
	createConfigFixState,
	evaluateConfigVariables,
	findConfigErrorRanges
} from './config-editor';

describe('config control matrix', () => {
	it.each([
		{
			name: 'top-level hpath',
			config: { hpath: 'C:/plugins/demo', enable: true },
			pathAliasIssue: false,
			pathAliasConflict: false
		},
		{
			name: 'HOUDINI_PATH inside env',
			config: { env: [{ HOUDINI_PATH: 'C:/plugins/demo' }], enable: true },
			pathAliasIssue: false,
			pathAliasConflict: false
		},
		{
			name: 'legacy path',
			config: { path: 'C:/plugins/demo', enable: true },
			pathAliasIssue: false,
			pathAliasConflict: false
		},
		{
			name: 'nested hpath',
			config: { nested: { hpath: 'C:/plugins/demo' }, enable: true },
			pathAliasIssue: true,
			pathAliasConflict: false
		},
		{
			name: 'root HOUDINI_PATH',
			config: { HOUDINI_PATH: 'C:/plugins/demo', enable: true },
			pathAliasIssue: true,
			pathAliasConflict: false
		},
		{
			name: 'duplicate aliases',
			config: {
				hpath: 'C:/plugins/demo',
				HOUDINI_PATH: 'C:/plugins/demo',
				env: [{ TOOL: 'A' }],
				enable: true
			},
			pathAliasIssue: true,
			pathAliasConflict: true
		}
	])('$name produces the expected issue shape', ({ config, pathAliasIssue, pathAliasConflict }) => {
		expect(Boolean(findPathAliasLocationIssue(config))).toBe(pathAliasIssue);
		expect(Boolean(findPathAliasConflict(config))).toBe(pathAliasConflict);
	});

	it.each([
		{
			name: 'hpath stays hpath',
			config: { hpath: 'C:/plugins/demo', enable: true },
			mutate: (state: ReturnType<typeof createConfigFixState>) => state,
			expected: { hpath: 'C:/plugins/demo', enable: true }
		},
		{
			name: 'legacy path migrates to hpath',
			config: { path: 'C:/plugins/demo', enable: true },
			mutate: (state: ReturnType<typeof createConfigFixState>) => {
				state.migrateLegacyPath = true;
				state.legacyPathAlias = 'hpath';
				return state;
			},
			expected: { hpath: 'C:/plugins/demo', enable: true }
		},
		{
			name: 'nested hpath moves to root',
			config: { nested: { hpath: 'C:/plugins/demo' }, enable: true },
			mutate: (state: ReturnType<typeof createConfigFixState>) => {
				state.applyPathAliasLocationFix = true;
				return state;
			},
			expected: { hpath: 'C:/plugins/demo', enable: true }
		},
		{
			name: 'root HOUDINI_PATH moves into env',
			config: { HOUDINI_PATH: 'C:/plugins/demo', enable: true },
			mutate: (state: ReturnType<typeof createConfigFixState>) => {
				state.legacyPathAlias = 'HOUDINI_PATH';
				state.applyPathAliasLocationFix = true;
				return state;
			},
			expected: { env: [{ HOUDINI_PATH: 'C:/plugins/demo' }], enable: true }
		},
		{
			name: 'duplicate aliases resolve to hpath',
			config: {
				hpath: 'C:/plugins/demo',
				HOUDINI_PATH: 'C:/plugins/demo',
				env: [{ TOOL: 'A' }],
				enable: true
			},
			mutate: (state: ReturnType<typeof createConfigFixState>) => {
				state.applyPathAliasFix = true;
				state.pathAliasResolution = 'keep-hpath';
				state.legacyPathAlias = 'hpath';
				return state;
			},
			expected: {
				hpath: 'C:/plugins/demo',
				env: [{ TOOL: 'A' }],
				enable: true
			}
		}
	])('$name produces the expected output', ({ config, mutate, expected }) => {
		const state = mutate(createConfigFixState(config, { defaultHpath: 'C:/plugins/demo' }));
		const output = JSON.parse(correctedConfigText(state, 'C:/plugins/demo')) as Record<
			string,
			unknown
		>;
		expect(output).toMatchObject(expected);
	});

	it('adds hpath when an unrecognized config enables the Path fix', () => {
		const config = {
			AvDemeisen: { shortname: 'ADEM' },
			JernauGurgeh: { shortname: 'JGUR' }
		};
		const state = createConfigFixState(config, { defaultHpath: 'C:/plugins/demo' });
		state.applyAddPathFix = true;
		const output = JSON.parse(correctedConfigText(state, 'C:/plugins/demo')) as Record<
			string,
			unknown
		>;
		expect(output).toMatchObject({
			AvDemeisen: { shortname: 'ADEM' },
			JernauGurgeh: { shortname: 'JGUR' },
			hpath: 'C:/plugins/demo'
		});
	});

	it('keeps unknown and custom package keys intact during path fixes', () => {
		const config = {
			AvDemeisen: { shortname: 'ADEM' },
			JernauGurgeh: { shortname: 'JGUR' },
			hpath: 'C:/plugins/qlib',
			enable: true
		};
		const corrected = applyPackageConfigFixes(config, {
			hpath: 'C:/plugins/qlib',
			pathAlias: 'hpath',
			writeHpath: false,
			preserveVersion: true
		});
		expect(corrected).toEqual(config);
	});

	it.each([
		{
			name: 'missing comma',
			source: '{\n  "hpath":"C:/plugins/demo"\n  "enable":true\n}',
			fixed: true
		},
		{
			name: 'trailing comma',
			source: '{\n  "hpath":"C:/plugins/demo",\n}',
			fixed: true
		},
		{
			name: 'missing brace',
			source: '{"hpath":"C:/plugins/demo"',
			fixed: false
		},
		{
			name: 'array root',
			source: '["C:/plugins/demo"]',
			fixed: false
		}
	])('$name is handled conservatively', ({ source, fixed }) => {
		const result = fixBasicJsonSyntax(source);
		expect(result.fixed).toBe(fixed);
		if (fixed) expect(inspectPackageConfig(result.text).fatal).toBe(false);
	});

	it('does not classify Houdini-predefined variables as unresolved', () => {
		const source =
			'{"hpath":"$HOUDINI_USER_PREF_DIR/packages/demo","env":{"SITE":"$HSITE","PACKAGE_DIR":"$HOUDINI_PACKAGE_DIR"}}';
		expect(findConfigErrorRanges(source, {}).some((range) => range.kind === 'variable')).toBe(false);
		expect(
			evaluateConfigVariables(source, {
				HSITE: 'C:/houdini/site',
				HOUDINI_PACKAGE_DIR: 'C:/houdini/packages'
			})
		).toContain('$HOUDINI_USER_PREF_DIR');
		expect(isHoudiniPredefinedVariable('HOUDINI_USER_PREF_DIR')).toBe(true);
		expect(isHoudiniPredefinedVariable('ARBITRARY_MISSING')).toBe(false);
	});

	it('still reports arbitrary missing variables', () => {
		const source = '{"hpath":"$MISSING_ROOT/plugins/demo"}';
		const ranges = findConfigErrorRanges(source, {});
		expect(ranges.some((range) => range.kind === 'variable')).toBe(true);
	});

	it('rejects non-object manifests even after basic syntax fixes', () => {
		const fixed = fixBasicJsonSyntax('["C:/plugins/demo"]');
		expect(fixed.fixed).toBe(false);
		expect(inspectPackageConfig('[]').issues[0]?.code).toBe('non-object');
	});
});
