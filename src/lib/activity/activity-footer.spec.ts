import { describe, expect, it } from 'vitest';
import { shouldShowActivityFooter } from './activity-footer';

describe('activity footer route visibility', () => {
	it('excludes the settings route with or without a trailing slash', () => {
		expect(shouldShowActivityFooter('/settings')).toBe(false);
		expect(shouldShowActivityFooter('/settings/')).toBe(false);
	});

	it('includes the footer on the other app routes', () => {
		expect(shouldShowActivityFooter('/')).toBe(true);
		expect(shouldShowActivityFooter('/discover')).toBe(true);
		expect(shouldShowActivityFooter('/install')).toBe(true);
		expect(shouldShowActivityFooter('/configure')).toBe(true);
		expect(shouldShowActivityFooter('/installs')).toBe(true);
	});
});
