import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat } from 'node:fs/promises';

const run = promisify(execFile);
export async function recycleCheckout(directory: string) {
	const info = await lstat(directory);
	if (!info.isDirectory() || info.isSymbolicLink())
		throw Error('Only an original checkout folder can be recycled.');
	const options = { windowsHide: true, env: { ...process.env, HPM_RECYCLE_PATH: directory } };
	if (process.platform === 'win32') {
		const script = [
			"$ErrorActionPreference='Stop'",
			'Add-Type -AssemblyName Microsoft.VisualBasic',
			'$folder=$env:HPM_RECYCLE_PATH',
			"if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($folder)).DriveType -ne 'Fixed') { throw 'Use Archive for network or removable drives.' }",
			"[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($folder, 'AllDialogs', 'SendToRecycleBin', 'ThrowException')"
		].join('\n');
		await run(
			'powershell.exe',
			['-NoProfile', '-STA', '-NonInteractive', '-Command', script],
			options
		);
	} else if (process.platform === 'darwin') {
		await run(
			'osascript',
			[
				'-e',
				'set targetFolder to POSIX file (system attribute "HPM_RECYCLE_PATH") as alias',
				'-e',
				'tell application "Finder" to delete targetFolder'
			],
			options
		);
	} else await run('gio', ['trash', '--', directory], options);
}
