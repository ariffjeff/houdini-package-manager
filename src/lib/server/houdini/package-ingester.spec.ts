import { describe, expect, it } from 'vitest';
import {
	fixBasicJsonSyntax,
	ingestPackageConfig,
	inspectPackageConfig,
	mergeHpmMetadataPreviewText,
	refreshHpmMetadataPreviewText
} from './package-ingester';

const ingestionOptions = {
	hpath: 'C:/HPM/plugins/example',
	hpm: {
		managed: true,
		repository: 'https://github.com/example/plugin',
		version: 'v1.0.0'
	}
};

describe('package config ingester', () => {
	it('refreshes stale HPM provenance without auto-merging in preview', () => {
		const source = JSON.stringify({
			hpath: '$PLUGIN',
			hpm: {
				managed: true,
				repository: 'https://github.com/example/plugin',
				version: 'v1.9.0',
				resolvedCommit: '1111111111111111111111111111111111111111',
				resolvedPath: 'C:/old/path',
				verified: true
			}
		});

		const preview = refreshHpmMetadataPreviewText(source, {
			managed: true,
			repository: 'https://github.com/example/plugin',
			version: 'v1.12',
			resolvedCommit: 'a1b2c3d4e5f6',
			resolvedPath: 'C:/new/path'
		});
		const parsed = JSON.parse(preview) as {
			hpm: Record<string, unknown>;
		};

		expect(parsed.hpm).toEqual({
			managed: true,
			repository: 'https://github.com/example/plugin',
			version: 'v1.12',
			resolvedCommit: 'a1b2c3d4e5f6',
			resolvedPath: 'C:/new/path'
		});
		expect(parsed.hpm).not.toHaveProperty('verified');
	});

	it('fixes missing commas between object properties', () => {
		const source = '{\n    "1000": [10, 80],\n    "1200": [120, 180]\n    "1100": [24, 96],\n}';
		const result = fixBasicJsonSyntax(source);

		expect(result.fixed).toBe(true);
		expect(result.text).toBe(
			'{\n    "1000": [10, 80],\n    "1200": [120, 180],\n    "1100": [24, 96]\n}'
		);
		expect(inspectPackageConfig(result.text).fatal).toBe(false);
	});

	it('adds HPM preview metadata without suppressing invalid JSON', () => {
		const source = '{\n    "1000": [10, 80],\n    "1200": [120, 180]\n    "1100": [24, 96],\n}';
		const preview = mergeHpmMetadataPreviewText(source, {
			managed: true,
			repository: 'https://github.com/example/plugin',
			version: 'v1.0.0'
		});

		expect(preview).toContain('"hpm"');
		expect(preview).toContain('"managed": true');
		expect(preview).not.toBe(source);
		expect(inspectPackageConfig(preview).fatal).toBe(true);
	});

	it('preserves custom repository keys while adding HPM metadata', () => {
		const result = ingestPackageConfig(
			JSON.stringify({
				path: '$PLUGIN_ROOT',
				version: '2.4.0',
				enable: false,
				custom: { keep: true },
				files: ['one.hda'],
				hpm: { sourceSetting: 'keep', managed: false }
			}),
			ingestionOptions
		);

		expect(result.inspection.fatal).toBe(false);
		expect(result.config).toEqual({
			hpath: 'C:/HPM/plugins/example',
			version: '2.4.0',
			enable: false,
			custom: { keep: true },
			files: ['one.hda'],
			hpm: { sourceSetting: 'keep', ...ingestionOptions.hpm }
		});
	});

	it('leaves HPM metadata out when no metadata options are supplied', () => {
		const result = ingestPackageConfig('{"hpath":"$PLUGIN_ROOT","enable":true}', {
			hpath: 'C:/HPM/plugins/example'
		});

		expect(result.config).toEqual({
			hpath: 'C:/HPM/plugins/example',
			enable: true
		});
	});

	it('preserves source formatting when adding HPM metadata without path fixes', () => {
		const source =
			'{\r\n' +
			'    "enable": true,\r\n' +
			'\r\n' +
			'    "custom": {\r\n' +
			'        "keep": "value"\r\n' +
			'    }\r\n' +
			'}\r\n';
		const result = ingestPackageConfig(source, {
			hpath: 'C:/HPM/plugins/example',
			applyPathFixes: false,
			hpm: ingestionOptions.hpm
		});

		expect(result.text).toBe(
			source.slice(0, -5) +
				',\r\n' +
				'    "hpm": {\r\n' +
				'        "managed": true,\r\n' +
				'        "repository": "https://github.com/example/plugin",\r\n' +
				'        "version": "v1.0.0"\r\n' +
				'    }\r\n' +
				'}\r\n'
		);
	});

	it('rejects malformed and non-object manifests', () => {
		const malformed = inspectPackageConfig('{"hpath":');
		expect(malformed.fatal).toBe(true);
		expect(malformed.issues[0]).toMatchObject({ code: 'invalid-json', severity: 'fatal' });
		expect(ingestPackageConfig('{"hpath":', ingestionOptions).config).toBeUndefined();

		const array = inspectPackageConfig('[]');
		expect(array.fatal).toBe(true);
		expect(array.issues[0]).toMatchObject({ code: 'non-object', severity: 'fatal' });
		expect(ingestPackageConfig('[]', ingestionOptions).config).toBeUndefined();
	});

	it('normalizes path aliases and reports conflicts before ingestion', () => {
		const inspected = inspectPackageConfig(
			JSON.stringify({
				hpath: 'C:/old/plugin',
				HOUDINI_PATH: 'C:/old/houdini',
				env: [{ SOURCE: '$hpath/bin' }],
				custom: 'keep'
			})
		);
		expect(inspected.issues).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ code: 'path-alias-conflict', severity: 'warning' })
			])
		);

		const result = ingestPackageConfig(inspected.rawText, ingestionOptions);
		expect(result.config).toEqual({
			env: [{ HOUDINI_PATH: 'C:/HPM/plugins/example', SOURCE: '$HOUDINI_PATH/bin' }],
			custom: 'keep',
			hpm: ingestionOptions.hpm
		});
	});

	it('uses the shared known-issues message for legacy path configs', () => {
		const inspection = inspectPackageConfig(JSON.stringify({ path: '$PLUGIN_ROOT', enable: true }));

		expect(inspection.issues).toContainEqual({
			code: 'deprecated-path',
			severity: 'warning',
			message: 'Config uses deprecated path key.'
		});
	});
});
