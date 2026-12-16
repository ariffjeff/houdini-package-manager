---
name: button-interaction-state
description: Define consistent button, toggle, and selectable-control states using the app's primary theme tokens and separate selection from interaction state.
---

# Button Interaction State Model

Every interactive control should be designed as two independent axes:

- **Selection state**: `off` or `on`
- **Interaction state**: `rest`, `hover`, `pressed`, `focus-visible`, or `disabled`

Do not treat hover as selection and do not let hover erase persistent selection.

## State Matrix

| State | Border | Background | Text/icon | Behavior |
|---|---|---|---|---|
| Off/rest | Neutral | Transparent or neutral surface | Muted | Default state |
| Off/hover | Brighter neutral or primary color | Primary-tinted surface | Brighter | Preview the available action |
| Off/pressed | Stronger neutral or primary color | Primary-tinted surface | Stronger contrast | Brief press feedback |
| On/rest | Strong primary color | Solid primary-app fill | High-contrast light text | Persistent selected state |
| On/hover | Brighter primary color | Solid or moderate primary-app fill | High-contrast light text | Keep selected semantics unmistakable |
| On/pressed | Strongest primary-color variant | Slightly darker primary-app fill | High-contrast light text | Brief press feedback without changing selection |
| Focus-visible | State-specific fill remains | State-specific fill remains | State-specific text/icon remains | Add a separate visible focus ring |
| Disabled | Neutral muted | Reduced surface/opacity | Muted | Suppress hover and pressed feedback |

## Implementation Rules

- Resolve primary colors through app theme tokens. Currently use `--accent-orange`; never hard-code a specific primary color such as green.
- Use one class or pseudo-state per axis, not a separate ad hoc style for every component combination.
- Keep selected-state classes explicit: for example, `.active`, `.selected`, or `aria-pressed="true"`.
- Apply hover only to the control or surface that the pointer is directly over.
- Keep a sibling toggle, gear, or card control neutral unless its own hover or selection state applies.
- Pressed is temporary and must return to the underlying rest or selected state after release.
- Focus is additive. It adds a visible ring while preserving the underlying selected/rest fill.
- Disabled controls must not respond to hover or pressed interactions.
- Use native `<button>`, `<input type="checkbox">`, or `<input type="radio">` semantics whenever possible.
- Keep transition durations consistent within a button family, typically 140ms for border, background, and text/icon changes.

## Hover Examples

```svelte
<button class="action-button" aria-pressed={isSelected}>
	...
</button>
```

```css
.action-button {
	border: 1px solid var(--line-strong);
	background: transparent;
	color: var(--text-muted);
}

.action-button:hover:not(:disabled),
.action-button:focus-visible:not(:disabled) {
	border-color: var(--accent-orange);
	background: color-mix(in srgb, var(--accent-orange) 16%, transparent);
	color: var(--text);
}

.action-button[aria-pressed='true'] {
	border-color: var(--accent-orange);
	background: var(--accent-orange);
	color: #fff;
}

.action-button[aria-pressed='true']:hover:not(:disabled) {
	background: color-mix(in srgb, var(--accent-orange) 82%, #fff);
}

.action-button:disabled {
	cursor: default;
	opacity: 0.55;
}
```
