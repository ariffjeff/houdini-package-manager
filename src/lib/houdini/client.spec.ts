import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstallPluginRequest, InstallPluginResponse } from './types';
import { installHoudiniPlugin } from './client';

const request: InstallPluginRequest = {
	pluginId: 'package:demo',
	version: 'v1.0.0',
	installIds: ['install:21.0'],
	destinationPath: 'C:/HPM/plugins/demo'
};

const result = {
	message: 'Installed Demo.',
	discovery: { installs: [], plugins: [], targets: [] }
} as unknown as InstallPluginResponse;

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('installHoudiniPlugin progress stream', () => {
	it('streams progress events and resolves the final install response', async () => {
		const events = [
			JSON.stringify({
				type: 'progress',
				progress: {
					stage: 'downloading',
					percentage: 47,
					message: 'Receiving objects: 47% (47/100)'
				}
			}),
			JSON.stringify({ type: 'complete', result })
		];
		const encoder = new TextEncoder();
		const chunks = [
			encoder.encode(`${events[0]}\n${events[1].slice(0, 25)}`),
			encoder.encode(`${events[1].slice(25)}\n`)
		];
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						for (const chunk of chunks) controller.enqueue(chunk);
						controller.close();
					}
				}),
				{ headers: { 'content-type': 'application/x-ndjson; charset=utf-8' } }
			)
		);
		vi.stubGlobal('fetch', fetchMock);
		const onProgress = vi.fn();

		await expect(installHoudiniPlugin(request, undefined, onProgress)).resolves.toEqual(result);

		expect(fetchMock).toHaveBeenCalledWith(
			'/__hpm/houdini/install-progress',
			expect.objectContaining({ method: 'POST' })
		);
		expect(onProgress).toHaveBeenCalledWith({
			stage: 'downloading',
			percentage: 47,
			message: 'Receiving objects: 47% (47/100)'
		});
	});

	it('surfaces errors sent after the progress stream starts', async () => {
		const encoder = new TextEncoder();
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(
				new Response(
					new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(
								encoder.encode(`${JSON.stringify({ type: 'error', error: 'Git fetch failed.' })}\n`)
							);
							controller.close();
						}
					}),
					{ headers: { 'content-type': 'application/x-ndjson; charset=utf-8' } }
				)
			)
		);

		await expect(installHoudiniPlugin(request, undefined, vi.fn())).rejects.toThrow(
			'Git fetch failed.'
		);
	});
});
