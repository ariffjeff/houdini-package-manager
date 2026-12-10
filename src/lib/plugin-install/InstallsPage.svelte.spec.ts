import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import InstallsPage from './InstallsPage.svelte';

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
	}>,
	cancelInstallJob: vi.fn(),
	retryInstallJob: vi.fn()
}));

const actionMock = vi.hoisted(() => ({
	runHoudiniPluginAction: vi.fn()
}));

vi.mock('./install-jobs.svelte', () => ({
	installJobsState: {
		get jobs() {
			return jobsMock.jobs;
		}
	},
	cancelInstallJob: jobsMock.cancelInstallJob,
	retryInstallJob: jobsMock.retryInstallJob
}));

vi.mock('$lib/houdini/client', () => ({
	runHoudiniPluginAction: actionMock.runHoudiniPluginAction
}));

afterEach(() => {
	cleanup();
	jobsMock.jobs = [];
	vi.clearAllMocks();
});

describe('InstallsPage.svelte', () => {
	it('opens the destination while working and reveals it after success', async () => {
		jobsMock.jobs = [
			{
				id: 'working-folder',
				pluginId: 'package:working-plugin',
				pluginName: 'Working Plugin',
				version: 'v1.0.0',
				installIds: ['install:21.0'],
				destinationPath: 'C:/HPM/plugins/WorkingPlugin',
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

		const activeJobs = page.getByRole('list', { name: 'Installation jobs in progress' });
		const history = page.getByRole('list', { name: 'Installation history' });
		await expect
			.element(page.getByRole('heading', { level: 2 }).nth(0))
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

		await expect.element(page.getByRole('status')).toHaveTextContent('No installation jobs yet.');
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

	it('shows terminal history when there are no working jobs', async () => {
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

		await expect
			.element(page.getByRole('list', { name: 'Installation jobs in progress' }))
			.not.toBeInTheDocument();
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

		await expect.element(page.getByText('Installation completed', { exact: true })).toBeVisible();
		await expect.element(page.getByText('Installation failed', { exact: true })).toBeVisible();
		await expect.element(page.getByText('Installation cancelled', { exact: true })).toBeVisible();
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
