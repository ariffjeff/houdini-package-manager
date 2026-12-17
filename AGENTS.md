## Project Configuration

- **Language**: TypeScript
- **Package Manager**: npm
- **Add-ons**: prettier, eslint, vitest, tailwindcss, mdsvex, ai-tools

---

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Available Svelte MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.

## Fast development workflow

- Inspect the owning implementation and directly related tests; avoid broad searches or rereading unrelated files.
- Make the smallest change that fully addresses the request, and keep validation proportional to its risk.
- For UI behavior, run the focused test case by name when supported; run the whole test file only when test selection is unavailable or the file is small. Run broader suites only for cross-cutting changes or when focused results indicate a need.
- For Svelte edits, always run the Svelte autofixer and format only changed files. Run `npm run check` when changing TypeScript types, component props/events, runes/reactivity, or integration boundaries; for isolated markup/style changes, use the focused behavior test and autofixer instead.
- Run each relevant check once after the final edit. If another edit follows, rerun only checks affected by that edit; do not repeat already-passing unrelated checks.
- Keep error output and validation results; distinguish failures caused by the change from environment or baseline issues.
- When a specialist is required, keep its objective to the affected component and exact test. Use synchronous execution for small changes; reserve background work for substantial independent tasks. If background work is used, do not poll repeatedly—wait for its completion notification and read once.
- Report approximate phase timings from available tool timestamps. Do not add extra commands solely to time work, and state when a tool hides its internal duration.

## Tests

Use hardcoded fixtures when useful, but keep expected results independent of the code under test.
Tests must verify intended behavior rather than implementation details or whether the implementation produces a self-consistent result.
Update tests only when the intended behavior changes—not merely to make an implementation pass.

## Git commits

Commit code changes continuously as each distinct change is completed.
Do not include a suggested commit message in chat when you are committing the changes yourself.

## Solution Quality Check

- Before implementing a requested feature/fix/etc., identify the underlying problem and the abstraction that owns it.
- If the requested approach looks like a workaround, briefly point that out and suggest the simplest established or standard solution instead.
- Prefer root-cause fixes over compensating logic, especially when a parser, library, framework feature, or existing helper already addresses the problem.
- For non-obvious tradeoffs, explain the recommendation plainly and then proceed with the best-practice option unless the user explicitly requires the workaround.

## Button Interaction State Model

Use `.github/skills/button-interaction-state/SKILL.md` when implementing or reviewing buttons, toggles, radio cards, gear controls, or any interactive control with persistent selection.


## Dependency Security

Do not add or install dependencies unless the user explicitly requests or authorizes it. A feature request alone does not authorize adding a dependency. If a dependency appears necessary and the user has not authorized it, pause implementation and ask for confirmation before proceeding.