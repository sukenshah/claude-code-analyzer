# Good first issue drafts

Copy each block into a GitHub issue labelled `good first issue`.

## 1. Export the prompt-history search results as CSV
Context: no export exists anywhere in the UI. Add a "Download CSV" button for the current search results (timestamp, project, session id, cost; never full prompt text unless the user opts in).
Files: `next-app/app/history/page.tsx`, `next-app/components/history/` (styles live in `HistoryView.module.css`)
Acceptance:
- Button downloads a CSV of the filtered hits.
- Fields with commas or quotes are escaped.
- Small pure helper `toCsv()` with a unit test in `next-app/test/`.

## 2. Add unit tests for `prompt-cost.ts`
Context: `promptCostsBySession`, `filterSessions`, `clipMeta` and `clipSessions` are used by many views but have no dedicated test file (only indirect coverage in `clip-sessions.test.ts`).
Files: `packages/analyzer/src/prompt-cost.ts`, new `packages/analyzer/test/prompt-cost.test.ts`
Acceptance:
- Tests cover per-prompt cost summing, project/days filtering and an empty-session case.
- `npm test -w packages/analyzer` passes.

## 3. Add unit tests for `htmlToText` and `artifactTextPieces`
Context: artifact search relies on these helpers, and only the search layer is tested.
Files: `packages/analyzer/src/artifact-text.ts`, new `packages/analyzer/test/artifact-text.test.ts`
Acceptance:
- `htmlToText` strips scripts, styles and tags, decodes entities and respects the cap.
- Each tool name (`publish_version`, `edit_version`, `publish_files`, `create_from_type`) yields the expected pieces.

## 4. Add unit tests for `next-app/lib/url.ts` and `pricing.ts`
Context: `next-app/test` only covers markdown and prompt-text formatting.
Files: `next-app/lib/url.ts`, `next-app/lib/pricing.ts`, new tests in `next-app/test/`
Acceptance:
- Tests for URL building and query encoding, and for pricing lookups including an unknown model.
- `npx vitest run next-app/test` passes.

## 5. Add a "Copy" button to code and path cells in tables
Context: session ids and project keys appear in `DataTable` rows but cannot be copied with one click.
Files: `next-app/components/ui/DataTable.tsx`, new small `CopyButton` in `next-app/components/ui/`, `next-app/components/ui/index.ts`
Acceptance:
- Reusable `CopyButton` uses design-system tokens (see `docs/DESIGN_SYSTEM.md`), has an accessible label and focus style.
- Used for session ids on the Sessions page.

## 6. Document how to use the MCP server from other projects and `npx`-style setup
Context: README shows a `.mcp.json` snippet, but not `claude mcp add` or the needed `npm run build:mcp` step order for global use.
Files: `README.md` ("Ask Claude about your usage")
Acceptance:
- Adds a `claude mcp add` example and a short troubleshooting note (server not visible until `/mcp` reconnect).
- Instructions verified against a fresh clone.

## 7. Add a screenshot gallery for the Sessions and Spend tabs to the README
Context: the feature tour has no image for Sessions or the Spend sub-tabs.
Files: `scripts/demo/`, `docs/screenshots/`, `README.md`
Acceptance:
- Screenshots captured from `npm run demo` only (no real data).
- Images under 300 KB each; README section updated.

## 8. Add tests for `getCandidateClaudeProjectsDirs`
Context: `config.ts` resolves the Claude projects directory from several candidates; behavior with `CLAUDE_DATA_DIR` and missing dirs is untested.
Files: `packages/analyzer/src/config.ts`, new `packages/analyzer/test/config.test.ts`
Acceptance:
- Tests cover env override, missing directory (returns null) and candidate ordering using a temp dir.
- Findings noted in the PR if Windows path handling looks wrong.
