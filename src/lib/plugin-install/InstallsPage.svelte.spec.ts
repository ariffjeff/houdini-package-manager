import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import type { ActivityEvent } from '$lib/activity/types';
import InstallsPage from './InstallsPage.svelte';
import type { InstallJobRecipe } from './types';

const jobsMock = vi.hoisted(() => ({
	jobs: [] as Array<{
		id: string;
		pluginId: string;
		pluginName: string;
		version: string;
		installIds?: string[];
		destinationPath?: string;
		installLabels: string[];
		status: 'working' | 'success' | 'error' | 'cancelled';
		stage:
			| 'preparing'
			| 'downloading'
			| 'resolving'
			| 'checking-out'
			| 'installing'
			| 'finalizing'
			| 'complete'
			| 'cancelled'
			| 'error';
		percentage?: number;
		message: string;
		startedAt: string;
		finishedAt?: string;
		recipe?: InstallJobRecipe;
	}>,
	cancelInstallJob: vi.fn(),
	retryInstallJob: vi.fn()
}));

const activityEventsMock = vi.hoisted(() => ({
	events: [] as ActivityEvent[]
}));

const actionMock = vi.hoisted(() => ({
	runHoudiniPluginAction: vi.fn()
}));

vi.mock('./install-jobs.svelte', () => ({
	installJobsState: {
		get jobs() {
			return jobsMock.jobs.map((job) => ({ ...job, installIds: job.installIds ?? [] }));
		}
	},
	cancelInstallJob: jobsMock.cancelInstallJob,
	retryInstallJob: jobsMock.retryInstallJob
}));

vi.mock('$lib/activity/activity-history.svelte', () => ({
	activityHistoryState: {
		get events() {
			return activityEventsMock.events;
		}
	}
}));

vi.mock('$lib/houdini/client', () => ({
	runHoudiniPluginAction: actionMock.runHoudiniPluginAction
}));

function makeRecipe(
	pluginId: string,
	pluginName: string,
	version: string,
	installId: string,
	destinationPath: string
): InstallJobRecipe {
	return {
		plugin: { id: pluginId, name: pluginName, packageFile: 'houdini.env' },
		selection: {
			packageFile: 'houdini.env',
			version,
			installIds: [installId],
			destinationPath,
			includeHpmMetadata: false,
			generatedConfigText: ''
		},
		options: { openInstalledFolder: false, openInstalledConfig: false },
		installs: [{ id: installId, label: installId }],
		identity: { pluginId, packageFile: 'houdini.env' }
	};
}

afterEach(() => {
	cleanup();
	jobsMock.jobs = [];
	activityEventsMock.events = [];
	vi.clearAllMocks();
});

describe('InstallsPage.svelte', () => {
	it('shows pending feedback and disables the folder action while revealing', async () => {
		let finishAction!: () => void;
		actionMock.runHoudiniPluginAction.mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					finishAction = resolve;
				})
		);
		activityEventsMock.events = [
			{
				id: 'pending-folder-feedback',
				timestamp: '2026-10-05T11:00:00.000Z',
				kind: 'install',
				status: 'success',
				title: 'Installed Feedback Plugin',
				detail: 'Installation completed.',
				install: {
					jobId: 'feedback-job',
					startedAt: '2026-10-05T10:00:00.000Z',
					installLabels: ['Houdini 21.0'],
					message: 'Installation completed.',
					pluginId: 'package:feedback-plugin',
					installId: 'install:21.0',
					destinationPath: 'C:/HPM/plugins/FeedbackPlugin'
				}
			}
		];
		render(InstallsPage);

		const folderButton = page.getByRole('button', {
			name: 'Reveal Feedback Plugin plugin folder'
		});
		await folderButton.click();

		await expect.element(page.getByText('Revealing folder…')).toBeVisible();
		await expect.element(folderButton).toBeDisabled();

		finishAction();
	});

	it('shows success feedback and keeps the folder action available for repeat use', async () => {
		actionMock.runHoudiniPluginAction.mockResolvedValue(undefined);
		activityEventsMock.events = [
			{
				id: 'successful-folder-feedback',
				timestamp: '2026-10-05T11:00:00.000Z',
				kind: 'install',
				status: 'success',
				title: 'Installed Feedback Plugin',
				detail: 'Installation completed.',
				install: {
					jobId: 'feedback-job',
					startedAt: '2026-10-05T10:00:00.000Z',
					installLabels: ['Houdini 21.0'],
					message: 'Installation completed.',
					pluginId: 'package:feedback-plugin',
					installId: 'install:21.0',
					destinationPath: 'C:/HPM/plugins/FeedbackPlugin'
				}
			}
		];
		render(InstallsPage);

		const folderButton = page.getByRole('button', {
			name: 'Reveal Feedback Plugin plugin folder'
		});
		await folderButton.click();

		await expect.element(page.getByText('Folder opened')).toBeVisible();
		await expect.element(folderButton).toBeEnabled();

		await folderButton.click();
		expect(actionMock.runHoudiniPluginAction).toHaveBeenCalledTimes(2);
	});

	it('opens the destination while working and reveals it after success', async () => {
		jobsMock.jobs = [
			{
				id: 'working-folder',
				pluginId: 'package:working-plugin',
				pluginName: 'Working Plugin',
				version: 'v1.0.0',
				installIds: ['install:21.0'],
				destinationPath: 'C:/HPM/plugins/WorkingPlugin',
				recipe: makeRecipe(
					'package:working-plugin',
					'Working Plugin',
					'v1.0.0',
					'install:21.0',
					'C:/HPM/plugins/WorkingPlugin'
				),
				installLabels: [],
				status: 'working',
				stage: 'installing',
				message: 'Installing…',
				startedAt: '2026-10-01T10:00:00.000Z'
			},
			{
				id: 'successful-folder',
				pluginId: 'package:successful-plugin',
				pluginName: 'Successful Plugin',
				version: 'v1.0.0',
				installIds: ['install:20.5'],
				destinationPath: 'C:/HPM/plugins/SuccessfulPlugin',
				recipe: makeRecipe(
					'package:successful-plugin',
					'Successful Plugin',
					'v1.0.0',
					'install:20.5',
					'C:/HPM/plugins/SuccessfulPlugin'
				),
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-10-02T10:00:00.000Z'
			},
			{
				id: 'failed-folder',
				pluginId: 'package:failed-plugin',
				pluginName: 'Failed Plugin',
				version: 'v1.0.0',
				installIds: ['install:20.5'],
				destinationPath: 'C:/HPM/plugins/FailedPlugin',
				installLabels: [],
				status: 'error',
				stage: 'error',
				message: 'Installation failed.',
				startedAt: '2026-10-03T10:00:00.000Z'
			},
			{
				id: 'cancelled-folder',
				pluginId: 'package:cancelled-plugin',
				pluginName: 'Cancelled Plugin',
				version: 'v1.0.0',
				installIds: ['install:20.5'],
				destinationPath: 'C:/HPM/plugins/CancelledPlugin',
				installLabels: [],
				status: 'cancelled',
				stage: 'cancelled',
				message: 'Installation cancelled.',
				startedAt: '2026-10-04T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await page
			.getByRole('button', { name: 'Open installation destination for Working Plugin' })
			.click();
		await page.getByRole('button', { name: 'Reveal Successful Plugin plugin folder' }).click();

		expect(actionMock.runHoudiniPluginAction).toHaveBeenNthCalledWith(1, {
			action: 'open-install-destination',
			pluginId: 'package:working-plugin',
			installId: 'install:21.0',
			destinationPath: 'C:/HPM/plugins/WorkingPlugin',
			mode: 'open'
		});
		expect(actionMock.runHoudiniPluginAction).toHaveBeenNthCalledWith(2, {
			action: 'open-install-destination',
			pluginId: 'package:successful-plugin',
			installId: 'install:20.5',
			destinationPath: 'C:/HPM/plugins/SuccessfulPlugin',
			mode: 'reveal'
		});
		await expect
			.element(page.getByRole('button', { name: /Failed Plugin plugin folder/ }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: /Cancelled Plugin plugin folder/ }))
			.not.toBeInTheDocument();
	});

	it('surfaces errors from the install destination action', async () => {
		actionMock.runHoudiniPluginAction.mockRejectedValue(new Error('Could not open folder.'));
		jobsMock.jobs = [
			{
				id: 'folder-error',
				pluginId: 'package:folder-error',
				pluginName: 'Folder Error',
				version: 'v1.0.0',
				installIds: ['install:21.0'],
				destinationPath: 'C:/HPM/plugins/FolderError',
				recipe: makeRecipe(
					'package:folder-error',
					'Folder Error',
					'v1.0.0',
					'install:21.0',
					'C:/HPM/plugins/FolderError'
				),
				installLabels: [],
				status: 'working',
				stage: 'installing',
				message: 'Installing…',
				startedAt: '2026-10-01T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await page
			.getByRole('button', { name: 'Open installation destination for Folder Error' })
			.click();

		await expect.element(page.getByRole('alert')).toHaveTextContent('Could not open folder.');
	});

	it('shows newest jobs first and both progress bars only while working', async () => {
		jobsMock.jobs = [
			{
				id: 'older',
				pluginId: 'old-plugin',
				pluginName: 'Completed Plugin',
				version: 'v1.0.0',
				installLabels: ['Houdini 20.5'],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-10-01T10:00:00.000Z'
			},
			{
				id: 'newer',
				pluginId: 'new-plugin',
				pluginName: 'Running Plugin',
				version: 'v2.0.0',
				installLabels: ['Houdini 21.0'],
				status: 'working',
				stage: 'finalizing',
				message: 'Installer response received. Finalizing installation…',
				startedAt: '2026-10-02T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		const activeRegion = page.getByRole('region', { name: 'In progress' });
		const activeJobs = activeRegion.getByRole('list', { name: 'Installation jobs in progress' });
		const history = page.getByRole('list', { name: 'Installation history' });
		await expect.element(activeRegion).toBeVisible();
		await expect
			.element(activeJobs.getByRole('heading', { name: 'Running Plugin' }))
			.toHaveTextContent('Running Plugin');
		await expect
			.element(history.getByRole('heading', { name: 'Completed Plugin' }))
			.toHaveTextContent('Completed Plugin');
		await expect
			.element(activeJobs.getByRole('listitem').nth(0))
			.toHaveTextContent('Running Plugin');
		await expect.element(activeJobs.getByRole('listitem').nth(1)).not.toBeInTheDocument();
		await expect
			.element(history.getByRole('listitem').nth(0))
			.toHaveTextContent('Completed Plugin');
		await expect.element(history.getByRole('listitem').nth(1)).not.toBeInTheDocument();
		await expect.element(page.getByText('Finalizing installation', { exact: true })).toBeVisible();
		await expect
			.element(
				page.getByRole('progressbar', {
					name: 'Overall installation estimate for Running Plugin'
				})
			)
			.toHaveAttribute('value', '95');
		await expect
			.element(page.getByRole('progressbar', { name: 'Installation progress for Running Plugin' }))
			.not.toHaveAttribute('value');
		await expect
			.element(
				page.getByRole('progressbar', {
					name: 'Overall installation estimate for Completed Plugin'
				})
			)
			.not.toBeInTheDocument();

		await page.getByRole('button', { name: 'Cancel Running Plugin installation' }).click();
		expect(jobsMock.cancelInstallJob).toHaveBeenCalledWith('newer');
		await expect
			.element(page.getByRole('button', { name: 'Cancel Completed Plugin installation' }))
			.not.toBeInTheDocument();
	});

	it('separates working progress cards from compact, newest-first terminal history', async () => {
		jobsMock.jobs = [
			{
				id: 'successful',
				pluginId: 'successful-plugin',
				pluginName: 'Successful Plugin',
				version: 'v1.0.0',
				installLabels: ['Houdini 20.5', 'Houdini 21.0'],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-10-01T10:00:00.000Z'
			},
			{
				id: 'working',
				pluginId: 'working-plugin',
				pluginName: 'Working Plugin',
				version: 'v2.0.0',
				installLabels: [],
				status: 'working',
				stage: 'installing',
				message: 'Installing plugin files…',
				startedAt: '2026-10-04T10:00:00.000Z'
			},
			{
				id: 'cancelled',
				pluginId: 'cancelled-plugin',
				pluginName: 'Cancelled Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'cancelled',
				stage: 'cancelled',
				message: 'Installation cancelled.',
				startedAt: '2026-10-02T10:00:00.000Z'
			},
			{
				id: 'failed',
				pluginId: 'failed-plugin',
				pluginName: 'Failed Plugin',
				version: 'v3.0.0',
				installLabels: ['Houdini 19.5'],
				status: 'error',
				stage: 'error',
				message: 'The installer returned an error.',
				startedAt: '2026-10-03T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		const activeJobs = page.getByRole('list', { name: 'Installation jobs in progress' });
		const historyRegion = page.getByRole('region', { name: 'Installation history' });
		const history = historyRegion.getByRole('list', { name: 'Installation history' });

		await expect
			.element(activeJobs.getByRole('listitem').nth(0))
			.toHaveTextContent('Working Plugin');
		await expect.element(activeJobs.getByRole('listitem').nth(1)).not.toBeInTheDocument();
		await expect.element(activeJobs.getByRole('heading', { name: 'Working Plugin' })).toBeVisible();
		await expect.element(history.getByRole('listitem').nth(3)).not.toBeInTheDocument();
		await expect.element(history.getByRole('heading', { name: 'Failed Plugin' })).toBeVisible();
		await expect.element(history.getByRole('heading', { name: 'Cancelled Plugin' })).toBeVisible();
		await expect.element(history.getByRole('heading', { name: 'Successful Plugin' })).toBeVisible();
		await expect.element(history.getByRole('heading').nth(0)).toHaveTextContent('Failed Plugin');
		await expect.element(history.getByRole('heading').nth(1)).toHaveTextContent('Cancelled Plugin');
		await expect
			.element(history.getByRole('heading').nth(2))
			.toHaveTextContent('Successful Plugin');

		const successItem = history.getByRole('listitem').filter({ hasText: 'Successful Plugin' });
		const errorItem = history.getByRole('listitem').filter({ hasText: 'Failed Plugin' });
		await expect.element(successItem).toHaveClass('history-item');
		await expect.element(successItem).not.toHaveClass('job-card');
		await expect.element(successItem).toHaveTextContent('Version v1.0.0');
		await expect
			.element(successItem)
			.toHaveTextContent('Houdini installations: Houdini 20.5, Houdini 21.0');
		await expect.element(successItem).toHaveTextContent('Started 2026-10-01T10:00:00.000Z');
		await expect
			.element(errorItem.getByRole('alert'))
			.toHaveTextContent('The installer returned an error.');
		await expect.element(history.getByRole('progressbar')).not.toBeInTheDocument();
	});

	it('shows retry and folder actions for persistent entries with recipes and deduplicates jobs', async () => {
		const successRecipe = makeRecipe(
			'persisted-success-plugin',
			'Persisted Success Plugin',
			'v2.0.0',
			'install:21.0',
			'C:/HPM/plugins/PersistedSuccess'
		);
		const errorRecipe = makeRecipe(
			'persisted-error-plugin',
			'Persisted Error Plugin',
			'v1.5.0',
			'install:20.5',
			'C:/HPM/plugins/PersistedError'
		);
		const cancelledRecipe = makeRecipe(
			'persisted-cancelled-plugin',
			'Persisted Cancelled Plugin',
			'v1.0.0',
			'install:19.5',
			'C:/HPM/plugins/PersistedCancelled'
		);
		activityEventsMock.events = [
			{
				id: 'persisted-success-event',
				timestamp: '2026-10-04T11:00:00.000Z',
				kind: 'install',
				status: 'success',
				title: 'Installed Persisted Success Plugin',
				detail: 'Persisted installation completed.',
				install: {
					jobId: 'persisted-success-job',
					startedAt: '2026-10-04T10:00:00.000Z',
					installLabels: ['Houdini 21.0'],
					message: 'Persisted installation completed.',
					recipe: successRecipe
				}
			},
			{
				id: 'persisted-error-event',
				timestamp: '2026-10-03T11:00:00.000Z',
				kind: 'install',
				status: 'error',
				title: 'Installation failed for Persisted Error Plugin',
				detail: 'Persisted installation failed.',
				install: {
					jobId: 'persisted-error-job',
					startedAt: '2026-10-03T10:00:00.000Z',
					installLabels: ['Houdini 20.5'],
					message: 'Persisted installation failed.',
					recipe: errorRecipe
				}
			},
			{
				id: 'persisted-cancelled-event',
				timestamp: '2026-10-02T11:00:00.000Z',
				kind: 'install',
				status: 'cancelled',
				title: 'Installation cancelled for Persisted Cancelled Plugin',
				detail: 'Persisted installation was cancelled.',
				install: {
					jobId: 'persisted-cancelled-job',
					startedAt: '2026-10-02T10:00:00.000Z',
					installLabels: ['Houdini 19.5'],
					message: 'Persisted installation was cancelled.',
					recipe: cancelledRecipe
				}
			}
		];
		jobsMock.jobs = [
			{
				id: 'persisted-success-job',
				pluginId: 'persisted-success-plugin',
				pluginName: 'Persisted Success Plugin',
				version: 'v2.0.0',
				installIds: ['install:21.0'],
				destinationPath: 'C:/HPM/plugins/PersistedSuccess',
				installLabels: ['Houdini 21.0'],
				status: 'success',
				stage: 'complete',
				message: 'Persisted installation completed.',
				startedAt: '2026-10-04T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		const history = page.getByRole('list', { name: 'Installation history' });
		const successItem = history
			.getByRole('listitem')
			.filter({ hasText: 'Persisted Success Plugin' });
		const errorItem = history.getByRole('listitem').filter({ hasText: 'Persisted Error Plugin' });
		const cancelledItem = history
			.getByRole('listitem')
			.filter({ hasText: 'Persisted Cancelled Plugin' });

		await expect.element(history.getByRole('listitem').nth(3)).not.toBeInTheDocument();
		await expect
			.element(
				successItem.getByRole('button', { name: 'Reveal Persisted Success Plugin plugin folder' })
			)
			.toBeVisible();
		await expect.element(successItem.getByRole('button', { name: 'Reinstall' })).toBeVisible();
		await expect.element(errorItem.getByRole('button', { name: 'Retry' })).toBeVisible();
		await expect.element(cancelledItem.getByRole('button')).not.toBeInTheDocument();

		await successItem.getByRole('button', { name: 'Reinstall' }).click();
		await errorItem.getByRole('button', { name: 'Retry' }).click();
		await successItem
			.getByRole('button', { name: 'Reveal Persisted Success Plugin plugin folder' })
			.click();

		expect(jobsMock.retryInstallJob).toHaveBeenNthCalledWith(1, 'persisted-success-job');
		expect(jobsMock.retryInstallJob).toHaveBeenNthCalledWith(2, 'persisted-error-job');
		expect(actionMock.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'open-install-destination',
			pluginId: 'persisted-success-plugin',
			installId: 'install:21.0',
			destinationPath: 'C:/HPM/plugins/PersistedSuccess',
			mode: 'reveal'
		});
	});

	it('reveals a successful activity folder target without enabling reinstall', async () => {
		activityEventsMock.events = [
			{
				id: 'successful-folder-without-recipe',
				timestamp: '2026-10-05T11:00:00.000Z',
				kind: 'install',
				status: 'success',
				title: 'Installed Folder Only Plugin',
				detail: 'Installation completed.',
				install: {
					jobId: 'folder-only-job',
					startedAt: '2026-10-05T10:00:00.000Z',
					installLabels: ['Houdini 21.0'],
					message: 'Installation completed.',
					pluginId: 'package:folder-only-plugin',
					installId: 'install:21.0',
					destinationPath: 'C:/HPM/plugins/FolderOnly'
				}
			}
		];
		render(InstallsPage);

		const history = page.getByRole('list', { name: 'Installation history' });
		const historyItem = history.getByRole('listitem').filter({ hasText: 'Folder Only Plugin' });
		await historyItem
			.getByRole('button', { name: 'Reveal Folder Only Plugin plugin folder' })
			.click();

		expect(actionMock.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'open-install-destination',
			pluginId: 'package:folder-only-plugin',
			installId: 'install:21.0',
			destinationPath: 'C:/HPM/plugins/FolderOnly',
			mode: 'reveal'
		});
		await expect
			.element(historyItem.getByRole('button', { name: 'Reinstall' }))
			.not.toBeInTheDocument();
		await expect
			.element(historyItem.getByRole('button', { name: 'Retry' }))
			.not.toBeInTheDocument();
	});

	it('renders legacy activity fields without inventing install details or actions', async () => {
		activityEventsMock.events = [
			{
				id: 'legacy-title-event',
				timestamp: '2026-10-02T11:00:00.000Z',
				kind: 'install',
				status: 'success',
				title: 'Installed Legacy Title Plugin',
				detail: 'Legacy title detail.'
			},
			{
				id: 'legacy-name-event',
				timestamp: '2026-10-01T11:00:00.000Z',
				kind: 'install',
				status: 'error',
				name: 'Legacy Named Plugin',
				message: 'Legacy named error detail.'
			}
		] as unknown as ActivityEvent[];
		render(InstallsPage);

		const history = page.getByRole('list', { name: 'Installation history' });
		const titleItem = history.getByRole('listitem').filter({ hasText: 'Legacy Title Plugin' });
		const nameItem = history.getByRole('listitem').filter({ hasText: 'Legacy Named Plugin' });

		await expect.element(titleItem).toHaveTextContent('success');
		await expect.element(titleItem).toHaveTextContent('Legacy title detail.');
		await expect.element(nameItem).toHaveTextContent('error');
		await expect.element(nameItem).toHaveTextContent('Legacy named error detail.');
		await expect.element(page.getByText(/^Version /)).not.toBeInTheDocument();
		await expect.element(page.getByText(/^Started /)).not.toBeInTheDocument();
		await expect.element(page.getByRole('button')).not.toBeInTheDocument();
	});

	it('formats a valid finished timestamp in local time without changing the started timestamp', async () => {
		jobsMock.jobs = [
			{
				id: 'finished-time',
				pluginId: 'finished-time-plugin',
				pluginName: 'Finished Time Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-03-07T01:02:03.000Z',
				finishedAt: '2026-03-07T04:05:06'
			},
			{
				id: 'afternoon-finished-time',
				pluginId: 'afternoon-finished-time-plugin',
				pluginName: 'Afternoon Finished Time Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-03-08T01:02:03.000Z',
				finishedAt: '2026-03-08T15:05:09'
			}
		];
		render(InstallsPage);

		const history = page.getByRole('list', { name: 'Installation history' });
		const morningHistoryItem = history
			.getByRole('listitem')
			.filter({ hasText: 'Finished Time Plugin' });
		const afternoonHistoryItem = history
			.getByRole('listitem')
			.filter({ hasText: 'Afternoon Finished Time Plugin' });
		await expect
			.element(morningHistoryItem.getByText('Started 2026-03-07T01:02:03.000Z', { exact: true }))
			.toBeVisible();
		await expect
			.element(morningHistoryItem.getByText('Finished 04:05:06, 07 MAR 2026', { exact: true }))
			.toBeVisible();
		await expect
			.element(afternoonHistoryItem.getByText('Finished 15:05:09, 08 MAR 2026', { exact: true }))
			.toBeVisible();
	});

	it('omits missing and invalid finished timestamps from terminal history', async () => {
		jobsMock.jobs = [
			{
				id: 'missing-finished-time',
				pluginId: 'missing-finished-time-plugin',
				pluginName: 'Missing Finished Time Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-03-07T01:02:03.000Z'
			},
			{
				id: 'invalid-finished-time',
				pluginId: 'invalid-finished-time-plugin',
				pluginName: 'Invalid Finished Time Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'error',
				stage: 'error',
				message: 'Installation failed.',
				startedAt: '2026-03-08T01:02:03.000Z',
				finishedAt: 'not-a-date'
			}
		];
		render(InstallsPage);

		await expect.element(page.getByText(/^Finished /)).not.toBeInTheDocument();
	});

	it('shows an accessible spinner only on working install cards', async () => {
		jobsMock.jobs = [
			{
				id: 'working',
				pluginId: 'working-plugin',
				pluginName: 'Working Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'installing',
				message: 'Installing…',
				startedAt: '2026-10-01T10:00:00.000Z'
			},
			{
				id: 'successful',
				pluginId: 'successful-plugin',
				pluginName: 'Successful Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-10-02T10:00:00.000Z'
			},
			{
				id: 'failed',
				pluginId: 'failed-plugin',
				pluginName: 'Failed Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'error',
				stage: 'error',
				message: 'The installer returned an error.',
				startedAt: '2026-10-03T10:00:00.000Z'
			},
			{
				id: 'cancelled',
				pluginId: 'cancelled-plugin',
				pluginName: 'Cancelled Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'cancelled',
				stage: 'cancelled',
				message: 'Installation cancelled.',
				startedAt: '2026-10-04T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await expect.element(page.getByText('working', { exact: true })).toBeVisible();
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Working Plugin' })
					.getByTestId('install-spinner')
			)
			.toHaveAttribute('aria-hidden', 'true');
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Successful Plugin' })
					.getByTestId('install-spinner')
			)
			.not.toBeInTheDocument();
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Failed Plugin' })
					.getByTestId('install-spinner')
			)
			.not.toBeInTheDocument();
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Cancelled Plugin' })
					.getByTestId('install-spinner')
			)
			.not.toBeInTheDocument();
	});

	it('explains when there are no installation jobs', async () => {
		render(InstallsPage);

		const activeRegion = page.getByRole('region', { name: 'In progress' });
		const emptyState = activeRegion.getByRole('status');
		await expect.element(activeRegion).toBeVisible();
		await expect.element(emptyState).toHaveTextContent('No installation jobs yet.');
		await expect.element(emptyState).toHaveStyle({ minHeight: '176px' });
		await expect
			.element(page.getByRole('link', { name: 'Configure an installation' }))
			.toHaveAttribute('href', '/install');
		await expect
			.element(page.getByRole('region', { name: 'Installation history' }))
			.not.toBeInTheDocument();
	});

	it('omits the history section when there are only working jobs', async () => {
		jobsMock.jobs = [
			{
				id: 'working',
				pluginId: 'working-plugin',
				pluginName: 'Working Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'installing',
				message: 'Installing…',
				startedAt: '2026-10-01T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await expect
			.element(page.getByRole('list', { name: 'Installation jobs in progress' }))
			.toBeVisible();
		await expect
			.element(page.getByRole('region', { name: 'Installation history' }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('list', { name: 'Installation history' }))
			.not.toBeInTheDocument();
	});

	it('shows an empty active area above terminal history when there are no working jobs', async () => {
		jobsMock.jobs = [
			{
				id: 'successful',
				pluginId: 'successful-plugin',
				pluginName: 'Successful Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-10-01T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		const activeRegion = page.getByRole('region', { name: 'In progress' });
		const activeEmptyState = activeRegion.getByRole('status');
		await expect.element(activeRegion).toBeVisible();
		await expect
			.element(page.getByRole('list', { name: 'Installation jobs in progress' }))
			.not.toBeInTheDocument();
		await expect
			.element(activeEmptyState)
			.toHaveTextContent('No installations are currently in progress.');
		await expect.element(activeEmptyState).toHaveStyle({ minHeight: '176px' });
		await expect.element(page.getByRole('region', { name: 'Installation history' })).toBeVisible();
		await expect
			.element(
				page
					.getByRole('list', { name: 'Installation history' })
					.getByRole('listitem')
					.filter({ hasText: 'Successful Plugin' })
			)
			.toBeVisible();
	});

	it('shows Git download progress as a determinate percentage', async () => {
		jobsMock.jobs = [
			{
				id: 'downloading',
				pluginId: 'downloading-plugin',
				pluginName: 'Downloading Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'downloading',
				percentage: 47,
				message: 'Receiving objects: 47% (47/100), 12.5 MiB | 2.4 MiB/s',
				startedAt: '2026-10-01T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await expect.element(page.getByText('Downloading plugin · 47%', { exact: true })).toBeVisible();
		await expect
			.element(
				page.getByRole('progressbar', {
					name: 'Overall installation estimate for Downloading Plugin'
				})
			)
			.toHaveAttribute('value', '24');
		await expect
			.element(
				page.getByRole('progressbar', { name: 'Installation progress for Downloading Plugin' })
			)
			.toHaveAttribute('value', '47');
		await expect
			.element(page.getByText('Receiving objects: 47% (47/100), 12.5 MiB | 2.4 MiB/s'))
			.toBeVisible();
	});

	it('shows preparing progress before Git reports a current-process percentage', async () => {
		jobsMock.jobs = [
			{
				id: 'preparing',
				pluginId: 'preparing-plugin',
				pluginName: 'Preparing Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'preparing',
				message: 'Preparing Git checkout…',
				startedAt: '2026-10-01T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await expect.element(page.getByText('Preparing installation', { exact: true })).toBeVisible();
		await expect
			.element(
				page.getByRole('progressbar', {
					name: 'Overall installation estimate for Preparing Plugin'
				})
			)
			.toHaveAttribute('value', '0');
		await expect
			.element(
				page.getByRole('progressbar', { name: 'Installation progress for Preparing Plugin' })
			)
			.toHaveAttribute('value', '0');
		await expect.element(page.getByText('Preparing Git checkout…')).toBeVisible();
	});

	it('maps representative Git stages to estimated whole-install values', async () => {
		jobsMock.jobs = [
			{
				id: 'resolving',
				pluginId: 'resolving-plugin',
				pluginName: 'Resolving Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'resolving',
				percentage: 50,
				message: 'Resolving deltas: 50%',
				startedAt: '2026-10-01T10:00:00.000Z'
			},
			{
				id: 'checking-out',
				pluginId: 'checking-out-plugin',
				pluginName: 'Checkout Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'checking-out',
				percentage: 50,
				message: 'Checking out files: 50%',
				startedAt: '2026-10-02T10:00:00.000Z'
			},
			{
				id: 'installing',
				pluginId: 'installing-plugin',
				pluginName: 'Installing Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'installing',
				message: 'Writing package configuration…',
				startedAt: '2026-10-03T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await expect
			.element(
				page.getByRole('progressbar', {
					name: 'Overall installation estimate for Resolving Plugin'
				})
			)
			.toHaveAttribute('value', '50');
		await expect
			.element(
				page.getByRole('progressbar', {
					name: 'Overall installation estimate for Checkout Plugin'
				})
			)
			.toHaveAttribute('value', '65');
		await expect
			.element(
				page.getByRole('progressbar', {
					name: 'Overall installation estimate for Installing Plugin'
				})
			)
			.toHaveAttribute('value', '75');
	});

	it('shows clear terminal outcomes without progress controls', async () => {
		jobsMock.jobs = [
			{
				id: 'successful',
				pluginId: 'successful-plugin',
				pluginName: 'Successful Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-10-01T10:00:00.000Z'
			},
			{
				id: 'failed',
				pluginId: 'failed-plugin',
				pluginName: 'Failed Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'error',
				stage: 'error',
				message: 'The installer returned an error.',
				startedAt: '2026-10-02T10:00:00.000Z'
			},
			{
				id: 'cancelled',
				pluginId: 'cancelled-plugin',
				pluginName: 'Cancelled Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'cancelled',
				stage: 'cancelled',
				message: 'Installation cancelled.',
				startedAt: '2026-10-03T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await expect.element(page.getByText('Installation completed')).toBeVisible();
		await expect.element(page.getByText('Installation failed')).toBeVisible();
		await expect.element(page.getByText('Installation cancelled.', { exact: true })).toBeVisible();
		await expect.element(page.getByText('The installer returned an error.')).toBeVisible();
		await expect.element(page.getByRole('progressbar')).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: /Cancel .* installation/ }))
			.not.toBeInTheDocument();
	});

	it('offers accessible Retry and Reinstall actions only for failed and successful jobs', async () => {
		jobsMock.jobs = [
			{
				id: 'successful',
				pluginId: 'successful-plugin',
				pluginName: 'Successful Plugin',
				version: 'v1.0.0',
				installIds: ['install:20.5'],
				destinationPath: 'C:/HPM/plugins/SuccessfulPlugin',
				recipe: makeRecipe(
					'successful-plugin',
					'Successful Plugin',
					'v1.0.0',
					'install:20.5',
					'C:/HPM/plugins/SuccessfulPlugin'
				),
				installLabels: [],
				status: 'success',
				stage: 'complete',
				message: 'Installed successfully.',
				startedAt: '2026-10-01T10:00:00.000Z'
			},
			{
				id: 'failed',
				pluginId: 'failed-plugin',
				pluginName: 'Failed Plugin',
				version: 'v1.0.0',
				recipe: makeRecipe(
					'failed-plugin',
					'Failed Plugin',
					'v1.0.0',
					'install:20.5',
					'C:/HPM/plugins/FailedPlugin'
				),
				installLabels: [],
				status: 'error',
				stage: 'error',
				message: 'The installer returned an error.',
				startedAt: '2026-10-02T10:00:00.000Z'
			},
			{
				id: 'working',
				pluginId: 'working-plugin',
				pluginName: 'Working Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'working',
				stage: 'installing',
				message: 'Installing…',
				startedAt: '2026-10-03T10:00:00.000Z'
			},
			{
				id: 'cancelled',
				pluginId: 'cancelled-plugin',
				pluginName: 'Cancelled Plugin',
				version: 'v1.0.0',
				installLabels: [],
				status: 'cancelled',
				stage: 'cancelled',
				message: 'Installation cancelled.',
				startedAt: '2026-10-04T10:00:00.000Z'
			}
		];
		render(InstallsPage);

		await page.getByRole('button', { name: 'Reveal Successful Plugin plugin folder' }).click();
		await page.getByRole('button', { name: 'Retry' }).click();
		await page.getByRole('button', { name: 'Reinstall' }).click();
		expect(jobsMock.retryInstallJob).toHaveBeenNthCalledWith(1, 'failed');
		expect(jobsMock.retryInstallJob).toHaveBeenNthCalledWith(2, 'successful');
		expect(actionMock.runHoudiniPluginAction).toHaveBeenCalledWith({
			action: 'open-install-destination',
			pluginId: 'successful-plugin',
			installId: 'install:20.5',
			destinationPath: 'C:/HPM/plugins/SuccessfulPlugin',
			mode: 'reveal'
		});
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Working Plugin' })
					.getByRole('button', { name: 'Retry' })
			)
			.not.toBeInTheDocument();
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Cancelled Plugin' })
					.getByRole('button', { name: 'Reinstall' })
			)
			.not.toBeInTheDocument();
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Cancelled Plugin' })
					.getByRole('button', { name: 'Retry' })
			)
			.not.toBeInTheDocument();
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Cancelled Plugin' })
					.getByRole('button', { name: /plugin folder/ })
			)
			.not.toBeInTheDocument();
	});
});
