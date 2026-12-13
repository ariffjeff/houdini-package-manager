import { describe, expect, it } from 'vitest';
import { parseGitProgressLine } from './git-checkout.js';

describe('parseGitProgressLine', () => {
	it('parses Git object transfer progress', () => {
		expect(
			parseGitProgressLine('Receiving objects:  47% (47/100), 12.50 MiB | 2.40 MiB/s')
		).toEqual({
			stage: 'downloading',
			percentage: 47,
			message: 'Receiving objects: 47% (47/100), 12.50 MiB | 2.40 MiB/s'
		});
	});

	it('maps resolving and checkout progress to their own stages', () => {
		expect(parseGitProgressLine('Resolving deltas: 100% (12/12)')).toMatchObject({
			stage: 'resolving',
			percentage: 100
		});
		expect(parseGitProgressLine('Updating files:  25% (1/4)')).toMatchObject({
			stage: 'checking-out',
			percentage: 25
		});
	});

	it('ignores Git diagnostics that do not contain a progress percentage', () => {
		expect(parseGitProgressLine('remote: Enumerating objects: 100, done.')).toBeNull();
	});
});
