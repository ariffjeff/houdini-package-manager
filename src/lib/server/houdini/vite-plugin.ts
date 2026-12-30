import { packageWorkspace } from './package-workspace.js';
import type { WorkspaceRequest } from '../../houdini/workspace.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { readJsonObject, sendJson } from '../http-json.js';
import type {
	HoudiniPluginAction,
	HoudiniScanRequest,
	InstallPluginRequest,
	PluginDestinationPreflightRequest
} from '../../houdini/types.js';
import {
	clearHoudiniDiscoveryCache,
	discoverHoudiniWorkspace,
	loadHoudiniDiscoverySnapshot,
	scanHoudiniWorkspace
} from './discovery.js';
import { installHoudiniPlugin, runHoudiniPluginAction } from './installer.js';
import { preflightPluginDestination } from './destination-preflight.js';
import type { InstallProgress } from '../../houdini/types.js';

const endpoint = '/__hpm/houdini/installs';
const snapshotEndpoint = '/__hpm/houdini/snapshot';
const clearCacheEndpoint = '/__hpm/houdini/clear-cache';
const scanEndpoint = '/__hpm/houdini/scan';
const installEndpoint = '/__hpm/houdini/install';
const installProgressEndpoint = '/__hpm/houdini/install-progress';
const destinationPreflightEndpoint = '/__hpm/houdini/destination-preflight';
const pluginActionEndpoint = '/__hpm/houdini/plugin-action';

export function houdiniDiscoveryPlugin(): Plugin {
	const handleRequest = async (
		request: IncomingMessage,
		response: ServerResponse,
		next: (error?: unknown) => void
	) => {
		const url = new URL(request.url ?? '/', 'http://localhost');
		if (request.method === 'POST' && url.pathname === '/__hpm/houdini/workspace') {
			try {
				if (!request.headers['content-type']?.startsWith('application/json'))
					throw Error('Expected JSON');
				const controller = new AbortController();
				response.once('close', () => {
					if (!response.writableEnded) controller.abort();
				});
				const body = await readJsonObject<WorkspaceRequest>(
					request,
					'Package workflow',
					'an object',
					2 * 1024 * 1024
				);
				sendJson(response, 200, await packageWorkspace(body, controller.signal), 'no-store');
			} catch (error) {
				sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
			}
			return;
		}
		if (request.method === 'POST' && url.pathname === installProgressEndpoint) {
			await handleInstallProgressRequest(request, response);
			return;
		}

		const isDiscoveryRequest = request.method === 'GET' && url.pathname === endpoint;
		const isSnapshotRequest = request.method === 'GET' && url.pathname === snapshotEndpoint;
		const isClearCacheRequest = request.method === 'POST' && url.pathname === clearCacheEndpoint;
		const isScanRequest = request.method === 'POST' && url.pathname === scanEndpoint;
		const isInstallRequest = request.method === 'POST' && url.pathname === installEndpoint;
		const isDestinationPreflightRequest =
			request.method === 'POST' && url.pathname === destinationPreflightEndpoint;
		const isPluginActionRequest =
			request.method === 'POST' && url.pathname === pluginActionEndpoint;
		if (
			!isDiscoveryRequest &&
			!isSnapshotRequest &&
			!isClearCacheRequest &&
			!isScanRequest &&
			!isInstallRequest &&
			!isDestinationPreflightRequest &&
			!isPluginActionRequest
		) {
			next();
			return;
		}

		try {
			const abortController = new AbortController();
			const abortInstall = () => {
				if (!response.writableEnded) abortController.abort();
			};
			request.once('aborted', abortInstall);
			response.once('close', abortInstall);
			const result = isDiscoveryRequest
				? await discoverHoudiniWorkspace()
				: isSnapshotRequest
					? await loadHoudiniDiscoverySnapshot()
					: isClearCacheRequest
						? await clearHoudiniDiscoveryCache()
						: isScanRequest
							? await scanHoudiniWorkspace(
									await readJsonObject<HoudiniScanRequest>(request, 'Install')
								)
							: isInstallRequest
								? await installHoudiniPlugin(
										await readJsonObject<InstallPluginRequest>(request, 'Install'),
										abortController.signal
									)
								: isDestinationPreflightRequest
									? await preflightPluginDestination(
											await readJsonObject<PluginDestinationPreflightRequest>(
												request,
												'Destination preflight'
											)
										)
									: await runHoudiniPluginAction(
											await readJsonObject<HoudiniPluginAction>(request, 'Install'),
											abortController.signal
										);
			if (isSnapshotRequest && !result) {
				sendJson(response, 404, { error: 'No saved Houdini discovery snapshot exists.' });
				return;
			}
			sendJson(response, 200, isClearCacheRequest ? { cleared: true } : result, 'no-store');
		} catch (error) {
			sendJson(response, 500, {
				error: error instanceof Error ? error.message : String(error)
			});
		}
	};

	return {
		name: 'hpm-houdini-discovery',
		configureServer(server) {
			server.middlewares.use(handleRequest);
		},
		configurePreviewServer(server) {
			server.middlewares.use(handleRequest);
		}
	};
}

async function handleInstallProgressRequest(
	request: IncomingMessage,
	response: ServerResponse
): Promise<void> {
	try {
		const installRequest = await readJsonObject<InstallPluginRequest>(request, 'Install');
		const abortController = new AbortController();
		const abortInstall = () => {
			if (!response.writableEnded) abortController.abort();
		};
		request.once('aborted', abortInstall);
		response.once('close', abortInstall);
		response.writeHead(200, {
			'content-type': 'application/x-ndjson; charset=utf-8',
			'cache-control': 'no-store',
			'x-accel-buffering': 'no'
		});
		response.flushHeaders();
		const writeEvent = (
			event:
				| { type: 'progress'; progress: InstallProgress }
				| {
						type: 'complete';
						result: Awaited<ReturnType<typeof installHoudiniPlugin>>;
				  }
				| { type: 'error'; error: string }
		) => {
			if (response.destroyed || response.writableEnded) return;
			response.write(`${JSON.stringify(event)}\n`);
		};

		try {
			const result = await installHoudiniPlugin(
				installRequest,
				abortController.signal,
				(progress) => writeEvent({ type: 'progress', progress })
			);
			writeEvent({ type: 'complete', result });
		} catch (error) {
			writeEvent({
				type: 'error',
				error: error instanceof Error ? error.message : String(error)
			});
		}
		if (!response.destroyed && !response.writableEnded) response.end();
	} catch (error) {
		if (!response.headersSent) {
			sendJson(response, 500, {
				error: error instanceof Error ? error.message : String(error)
			});
		} else if (!response.destroyed && !response.writableEnded) {
			response.end(
				`${JSON.stringify({
					type: 'error',
					error: error instanceof Error ? error.message : String(error)
				})}\n`
			);
		}
	}
}
