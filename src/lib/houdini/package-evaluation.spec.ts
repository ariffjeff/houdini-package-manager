import { expect, it } from 'vitest';
import { evaluatePackage, targetExpression } from './package-evaluation';
import { conditionMatches } from './activation';
it('resolves Axiom-style overrides by compiler, OS and build without leaking the fallback', () => {
	const condition =
		"houdini_version == '21.0.559' and houdini_os == 'linux' and houdini_platform_build == 'gcc.11.2'";
	const config = {
		env: [
			{ ROOT: '$HOUDINI_PACKAGE_PATH/plugin' },
			{
				TOOLS: [
					{ [condition]: '$ROOT/functional', process_order: 2, method: 'replace' },
					{ method: 'replace', process_order: 1, value: '$ROOT/fallback' }
				]
			},
			{
				HOUDINI_PATH: [
					{ [condition]: '$ROOT/linux', method: 'append' },
					{ method: 'append', value: ['$TOOLS', '$ROOT/common'] }
				]
			}
		]
	};
	const context = {
		HOUDINI_PACKAGE_PATH: '/packages',
		houdini_version: '21.0.559',
		houdini_os: 'linux',
		houdini_platform_build: 'gcc.11.2'
	};
	expect(evaluatePackage(config, context).paths).toEqual([
		'/packages/plugin/linux',
		'/packages/plugin/functional',
		'/packages/plugin/common'
	]);
	expect(evaluatePackage(config, { ...context, houdini_version: '22.0.508' }).paths).toEqual([
		'/packages/plugin/fallback',
		'/packages/plugin/common'
	]);
	expect(evaluatePackage(config, { ...context, houdini_os: 'macos' }).variables.TOOLS).toBe(
		'/packages/plugin/fallback'
	);
	expect(
		evaluatePackage(config, { ...context, houdini_platform_build: 'gcc.9.3' }).variables.TOOLS
	).toBe('/packages/plugin/fallback');
	expect(config.env[0].ROOT).toBe('$HOUDINI_PACKAGE_PATH/plugin');
});
it('builds bounded, exact and open-ended Houdini expressions', () => {
	const rule = targetExpression({
		minimum: '20.5',
		maximum: '21.0.559',
		excludeMax: true,
		os: 'windows'
	});
	expect(rule).toBe(
		"houdini_version >= '20.5' and houdini_version < '21.0.559' and houdini_os == 'windows'"
	);
	expect(conditionMatches(rule, { houdini_version: '21.0.559', houdini_os: 'windows' })).toBe(
		false
	);
	expect(targetExpression({ minimum: '21.0', maximum: '21.0' })).toBe("houdini_version == '21.0'");
	expect(targetExpression({ maximum: '22' })).toBe("houdini_version <= '22'");
	expect(() => targetExpression({ minimum: '22', maximum: '21.5' })).toThrow();
	expect(() => targetExpression({ minimum: '21.0+', maximum: '22' })).toThrow();
});
