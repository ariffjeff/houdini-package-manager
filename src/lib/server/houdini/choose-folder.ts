import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
const run = promisify(execFile);

// Pass a path as data only. The picker returns the selected folder or empty on cancel.
export async function chooseFolder(initial?: string) {
	const start = initial && path.isAbsolute(initial) ? initial : '';
	const options = {
		windowsHide: true,
		encoding: 'utf8' as const,
		env: { ...process.env, HPM_INITIAL_FOLDER: start }
	};
	try {
		if (process.platform === 'win32') {
			const script = [
				'[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
				'Add-Type -AssemblyName System.Windows.Forms',
				'$picker = [System.Windows.Forms.FolderBrowserDialog]::new()',
				'$picker.Description = "Choose a plugin folder"',
				'$picker.SelectedPath = $env:HPM_INITIAL_FOLDER',
				'try { if ($picker.ShowDialog() -eq "OK") { [Console]::Write($picker.SelectedPath) } } finally { $picker.Dispose() }'
			].join('\n');
			return (
				await run(
					'powershell.exe',
					['-NoProfile', '-STA', '-NonInteractive', '-Command', script],
					options
				)
			).stdout.trim();
		}
		if (process.platform === 'darwin')
			return (
				await run(
					'osascript',
					['-e', 'POSIX path of (choose folder with prompt "Choose a plugin folder")'],
					options
				)
			).stdout.trim();
		return (
			await run(
				'zenity',
				['--file-selection', '--directory', ...(start ? ['--filename=' + start + path.sep] : [])],
				options
			)
		).stdout.trim();
	} catch (e) {
		const error = e as NodeJS.ErrnoException;
		if (
			(process.platform === 'linux' && String(error.code) === '1') ||
			error.message.includes('(-128)')
		)
			return '';
		throw Error(
			'Could not open the folder picker. Select a known location or paste its full path.',
			{ cause: e }
		);
	}
}
