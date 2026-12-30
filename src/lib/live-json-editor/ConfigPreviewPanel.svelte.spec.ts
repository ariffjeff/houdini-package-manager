import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ConfigPreviewPanel from './ConfigPreviewPanel.svelte';

describe('ConfigPreviewPanel.svelte', () => {
	it('copies the preview config from the top-right copy button', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText }
		});
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "hpath": "$QLIB"\n}',
			evaluatedVariables: {},
			editable: false
		});

		await page.getByRole('button', { name: 'Copy config' }).click();
		expect(writeText).toHaveBeenCalledWith('{\n  "hpath": "$QLIB"\n}');
		await expect.element(page.getByRole('button', { name: 'Config copied' })).toBeInTheDocument();
	});

	it('keeps Show evaluated enabled even when evaluation has no effect', async () => {
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "hpath": "C:/plugins/demo"\n}',
			evaluatedVariables: {},
			editable: false,
			disabled: true
		});

		await expect.element(page.getByRole('checkbox', { name: 'Show evaluated' })).toBeEnabled();
		await page.getByRole('checkbox', { name: 'Show evaluated' }).click();
		await expect.element(page.getByRole('checkbox', { name: 'Show evaluated' })).toBeChecked();
	});

	it('underlines errors initially and only fills the hovered matched range', async () => {
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "hpath": "$MISSING/bin"\n}',
			evaluatedVariables: {},
			editable: false,
			highlightedControllerId: null
		});

		const unresolved = page.getByText('$MISSING').element();
		expect(unresolved.classList.contains('config-error-variable')).toBe(true);
		expect(unresolved.classList.contains('hpm-controller-highlight')).toBe(false);
	});

	it('fills only the error range matching the active hovered controller', async () => {
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "hpath": "$MISSING/bin"\n}',
			evaluatedVariables: {},
			editable: false,
			highlightedControllerId: 'undefined-variable'
		});

		const unresolved = page.getByText('$MISSING').element();
		expect(unresolved.classList.contains('hpm-controller-highlight')).toBe(true);
	});

	it('shows manual edit error descriptions without blocking text editing', async () => {
		let editedText = '';
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "hpath": "$MISSING/bin"\n}',
			evaluatedVariables: {},
			editable: true,
			onEdit: (text: string) => (editedText = text)
		});

		const editor = page.getByRole('textbox', { name: 'Corrected package manifest JSON' });
		const rect = editor.element().getBoundingClientRect();
		editor.element().dispatchEvent(
			new PointerEvent('pointermove', {
				clientX: rect.left + 105,
				clientY: rect.top + 40,
				bubbles: true
			})
		);
		await expect.element(page.getByRole('tooltip')).toBeInTheDocument();

		await editor.fill('{"hpath":"C:/plugins"}');
		await expect.element(editor).toHaveValue('{"hpath":"C:/plugins"}');
		expect(editedText).toBe('{"hpath":"C:/plugins"}');
	});

	it('highlights unresolved variable calls by default and can disable highlighting', async () => {
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "hpath": "$MISSING/bin"\n}',
			evaluatedVariables: {},
			editable: false
		});

		const highlightToggle = page.getByRole('checkbox', { name: 'Highlight errors' });
		await expect.element(highlightToggle).toBeChecked();

		const unresolved = page.getByText('$MISSING').element();
		expect(unresolved.classList.contains('config-error-variable')).toBe(true);
		expect(unresolved.getAttribute('data-tooltip')).toBe('Unresolved variable: $MISSING');

		await highlightToggle.click();
		await expect.element(highlightToggle).not.toBeChecked();
		expect(unresolved.classList.contains('config-error-variable')).toBe(false);
	});

	it('maps hovered error text to its related config control', async () => {
		const onLockedRangeHover = vi.fn();
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "hpath": "$MISSING/bin"\n}',
			evaluatedVariables: {},
			editable: false,
			onLockedRangeHover
		});

		const unresolved = page.getByText('$MISSING').element();
		unresolved.dispatchEvent(new PointerEvent('pointerenter'));
		expect(onLockedRangeHover).toHaveBeenCalledWith(
			expect.objectContaining({
				controllerId: 'undefined-variable'
			})
		);

		unresolved.dispatchEvent(new PointerEvent('pointerleave'));
		expect(onLockedRangeHover).toHaveBeenCalledWith(null);
	});

	it('does not let raw or evaluated modes enable error highlighting', async () => {
		render(ConfigPreviewPanel, {
			originalText: '{\n  "hpath": "$ROOT/plugin/$MISSING/bin"\n}',
			previewText: '{\n  "hpath": "$ROOT/plugin/$MISSING/bin"\n}',
			evaluatedVariables: { ROOT: 'C:/plugins' },
			editable: true
		});

		await page.getByRole('checkbox', { name: 'Highlight errors' }).click();
		await page.getByRole('checkbox', { name: 'Show raw' }).click();
		await expect
			.element(page.getByText('$MISSING'))
			.not.toHaveAttribute('data-tooltip', /Unresolved variable/);

		await page.getByRole('checkbox', { name: 'Show evaluated' }).click();
		await expect
			.element(page.getByText('$MISSING'))
			.not.toHaveAttribute('data-tooltip', /Unresolved variable/);
	});

	it('shares diff, edit, and raw-original modes', async () => {
		render(ConfigPreviewPanel, {
			originalText: '{\n  "path": "old"\n}',
			previewText: '{\n  "hpath": "new"\n}',
			editable: true
		});

		const diffToggle = page.getByRole('checkbox', { name: 'Show diff' });
		const rawToggle = page.getByRole('checkbox', { name: 'Show raw' });

		await expect.element(page.getByText('Editable', { exact: true })).toBeVisible();
		await expect.element(diffToggle).not.toBeChecked();
		await expect.element(page.getByText('"hpath": "new"')).toBeInTheDocument();
		await expect
			.element(page.getByRole('textbox', { name: 'Corrected package manifest JSON' }))
			.toBeInTheDocument();

		await diffToggle.click();
		await expect.element(page.getByText('Editable · Right pane')).toBeVisible();
		await expect.element(diffToggle).toBeChecked();
		await expect.element(page.getByText('"path": "old"')).toBeInTheDocument();
		await expect
			.element(page.getByRole('textbox', { name: 'Corrected package manifest JSON' }))
			.toBeInTheDocument();

		await rawToggle.click();
		await expect.element(page.getByText('Read only · Original')).toBeVisible();
		await expect.element(diffToggle).not.toBeChecked();
		await expect.element(page.getByText('"path": "old"')).toBeInTheDocument();
	});

	it('keeps editing on the canonical text when the diff contains removed rows', async () => {
		const original = '{\n  "path": "old",\n  "enabled": true\n}';
		const preview = '{\n  "hpath": "new",\n  "enabled": true\n}';
		let editedText = '';

		render(ConfigPreviewPanel, {
			originalText: original,
			previewText: preview,
			editable: true,
			onEdit: (text: string) => (editedText = text)
		});

		await page.getByRole('checkbox', { name: 'Show diff' }).click();
		await expect.element(page.getByText('"path": "old"')).toBeInTheDocument();
		const editor = page.getByRole('textbox', { name: 'Corrected package manifest JSON' });
		const right = document.querySelector('.config-editable-diff .config-code-preview')!;
		expect(right.querySelector('.json-token-key')?.textContent).toContain('hpath');
		expect(right.querySelector('.json-token-string')?.textContent).toContain('new');
		const editedPreview = preview.replace('"new"', '"custom"');
		await editor.fill(editedPreview);

		await expect.element(editor).toHaveValue(editedPreview);
		expect(editedText).toBe(editedPreview);
	});

	it('rejects edits that touch a controlled config range', async () => {
		const source = '{\n  "path": "old",\n  "enabled": true\n}';
		const pathStart = source.indexOf('"path"');
		const pathEnd = source.indexOf(',', pathStart);
		let editedText = '';

		render(ConfigPreviewPanel, {
			originalText: source,
			previewText: source,
			editable: true,
			lockedRanges: [{ start: pathStart, end: pathEnd, controllerId: 'plugin-destination' }],
			onEdit: (text: string) => (editedText = text)
		});

		const editor = page.getByRole('textbox', { name: 'Corrected package manifest JSON' });
		await editor.fill(source.replace('"old"', '"custom"'));
		await expect.element(editor).toHaveValue(source);
		expect(editedText).toBe('');
	});

	it('does not show a lock indicator in locked mode', async () => {
		render(ConfigPreviewPanel, {
			originalText: '',
			previewText: '{\n  "path": "controlled"\n}',
			editable: true,
			locked: true
		});

		await expect
			.element(
				page.getByRole('img', { name: 'Config editing is locked while an autofix is enabled' })
			)
			.not.toBeInTheDocument();
	});
});
