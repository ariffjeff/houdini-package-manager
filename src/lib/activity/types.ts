import type { InstallJobRecipe } from '#lib/plugin-install/types.ts';

export type ActivityEventKind =
	'scan' | 'sync' | 'plugin' | 'hconfig' | 'install' | 'migration' | 'config';

export type ActivityEventStatus = 'success' | 'error' | 'cancelled';

export type InstallActivityMetadata = {
	jobId: string;
	startedAt: string;
	installLabels: string[];
	message: string;
	recipe?: InstallJobRecipe;
	pluginId?: string;
	installId?: string;
	destinationPath?: string;
};

export type ActivityEvent = {
	id: string;
	timestamp: string;
	kind: ActivityEventKind;
	status: ActivityEventStatus;
	title: string;
	detail: string;
	install?: InstallActivityMetadata;
};
