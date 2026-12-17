import type {
	HoudiniDiscoveryResponse,
	HoudiniScanRequest,
	InstallPluginRequest,
	InstallPluginResponse,
	InstallProgress,
	HoudiniPluginAction,
	HoudiniPluginActionResponse,
	PluginDestinationPreflight,
	PluginDestinationPreflightRequest
} from './types';

const discoveryEndpoint = '/__hpm/houdini/installs';
const snapshotEndpoint = '/__hpm/houdini/snapshot';
const clearCacheEndpoint = '/__hpm/houdini/clear-cache';
const scanEndpoint = '/__hpm/houdini/scan';
const destinationPreflightEndpoint = '/__hpm/houdini/destination-preflight';

export async function fetchHoudiniDiscovery(): Promise<HoudiniDiscoveryResponse> {
	const response = await fetch(discoveryEndpoint, { cache: 'no-store' });
	if (!response.ok) {
		let message = `Houdini discovery failed with HTTP ${response.status}.`;
		try {
			const body = (await response.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {
			// Keep the HTTP error when the bridge did not return JSON.
		}
		throw new Error(message);
	}

	return (await response.json()) as HoudiniDiscoveryResponse;
}

export async function fetchHoudiniDiscoverySnapshot(): Promise<HoudiniDiscoveryResponse | null> {
	const response = await fetch(snapshotEndpoint, { cache: 'no-store' });
	if (response.status === 404) return null;
	if (!response.ok) {
		let message = `Saved Houdini discovery failed with HTTP ${response.status}.`;
		try {
			const body = (await response.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {
			// Keep the HTTP error when the bridge did not return JSON.
		}
		throw new Error(message);
	}

	return (await response.json()) as HoudiniDiscoveryResponse;
}

export async function clearHoudiniDiscoveryCache(): Promise<void> {
	const response = await fetch(clearCacheEndpoint, { method: 'POST', cache: 'no-store' });
	if (!response.ok) {
		let message = `Houdini cache clearing failed with HTTP ${response.status}.`;
		try {
			const body = (await response.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {
			// Keep the HTTP error when the bridge did not return JSON.
		}
		throw new Error(message);
	}
}

export async function scanHoudiniWorkspace(
	request: HoudiniScanRequest,
	signal?: AbortSignal
): Promise<HoudiniDiscoveryResponse> {
	const response = await fetch(scanEndpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
		cache: 'no-store',
		signal
	});
	if (!response.ok) {
		let message = `Houdini ${request.stage} scan failed with HTTP ${response.status}.`;
		try {
			const body = (await response.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {
			// Keep the HTTP error when the bridge did not return JSON.
		}
		throw new Error(message);
	}

	return (await response.json()) as HoudiniDiscoveryResponse;
}

export async function preflightPluginDestination(
	request: PluginDestinationPreflightRequest,
	signal?: AbortSignal
): Promise<PluginDestinationPreflight> {
	const response = await fetch(destinationPreflightEndpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
		cache: 'no-store',
		signal
	});
	if (!response.ok) {
		let message = `Plugin destination preflight failed with HTTP ${response.status}.`;
		try {
			const body = (await response.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {}
		throw new Error(message);
	}
	return (await response.json()) as PluginDestinationPreflight;
}

export async function installHoudiniPlugin(
	request: InstallPluginRequest,
	signal?: AbortSignal,
	onProgress?: (progress: InstallProgress) => void
): Promise<InstallPluginResponse> {
	const response = await fetch(
		onProgress ? '/__hpm/houdini/install-progress' : '/__hpm/houdini/install',
		{
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				...(onProgress ? { accept: 'application/x-ndjson' } : {})
			},
			body: JSON.stringify(request),
			signal
		}
	);
	if (!response.ok) {
		let message = `Plugin installation failed with HTTP ${response.status}.`;
		try {
			const body = (await response.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {
			// Keep the HTTP error when the bridge did not return JSON.
		}
		throw new Error(message);
	}

	if (onProgress && response.headers.get('content-type')?.includes('application/x-ndjson')) {
		return await readInstallProgressStream(response, onProgress);
	}

	return (await response.json()) as InstallPluginResponse;
}

async function readInstallProgressStream(
	response: Response,
	onProgress: (progress: InstallProgress) => void
): Promise<InstallPluginResponse> {
	if (!response.body) throw new Error('The install progress stream was empty.');

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let bufferedText = '';
	let result: InstallPluginResponse | undefined;
	const readLine = (line: string) => {
		if (!line.trim()) return;
		let event: unknown;
		try {
			event = JSON.parse(line) as unknown;
		} catch (error) {
			throw new Error('The install progress stream returned invalid JSON.', { cause: error });
		}
		if (!isRecord(event) || typeof event.type !== 'string') {
			throw new Error('The install progress stream returned an invalid event.');
		}
		if (event.type === 'progress') {
			if (!isInstallProgress(event.progress)) {
				throw new Error('The install progress stream returned invalid progress data.');
			}
			onProgress(event.progress);
			return;
		}
		if (event.type === 'error') {
			throw new Error(
				typeof event.error === 'string' ? event.error : 'Plugin installation failed.'
			);
		}
		if (event.type === 'complete' && isInstallPluginResponse(event.result)) {
			result = event.result;
			return;
		}
		throw new Error('The install progress stream returned an unknown event.');
	};

	try {
		while (true) {
			const { done, value } = await reader.read();
			bufferedText += decoder.decode(value, { stream: !done });
			const lines = bufferedText.split('\n');
			bufferedText = lines.pop() ?? '';
			for (const line of lines) readLine(line);
			if (done) break;
		}
		if (bufferedText) readLine(bufferedText);
	} finally {
		reader.releaseLock();
	}

	if (!result) throw new Error('The install progress stream ended before installation completed.');
	return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isInstallProgress(value: unknown): value is InstallProgress {
	if (!isRecord(value) || typeof value.message !== 'string') return false;
	if (
		value.stage !== 'downloading' &&
		value.stage !== 'resolving' &&
		value.stage !== 'checking-out' &&
		value.stage !== 'installing'
	) {
		return false;
	}
	return (
		value.percentage === undefined ||
		(typeof value.percentage === 'number' &&
			Number.isFinite(value.percentage) &&
			value.percentage >= 0 &&
			value.percentage <= 100)
	);
}

function isInstallPluginResponse(value: unknown): value is InstallPluginResponse {
	return (
		isRecord(value) &&
		typeof value.message === 'string' &&
		isRecord(value.discovery) &&
		Array.isArray(value.discovery.installs) &&
		Array.isArray(value.discovery.plugins) &&
		Array.isArray(value.discovery.targets)
	);
}

export async function runHoudiniPluginAction(
	request: HoudiniPluginAction,
	signal?: AbortSignal
): Promise<HoudiniPluginActionResponse> {
	const response = await fetch('/__hpm/houdini/plugin-action', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
		signal
	});
	if (!response.ok) {
		let message = `Plugin action failed with HTTP ${response.status}.`;
		try {
			const body = (await response.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {
			// Keep the HTTP error when the bridge did not return JSON.
		}
		throw new Error(message);
	}

	return (await response.json()) as HoudiniPluginActionResponse;
}
