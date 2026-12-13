# packages/analyzer

Core library (`@claude-analyzer/analyzer`): parses Claude Code JSONL logs into `SessionRecord`/`TurnRecord`/`SessionMeta`, caches them in SQLite, and builds every analytics bundle used by the MCP server and the Next.js app. Types live in `src/types.ts`; public surface is `src/index.ts`.

## Modules (src/)
- `scanner.ts` / `config.ts` — locate `~/.claude/projects` (and candidates), persisted config in `~/.claude-analyzer/config.json`.
- `parser.ts` — JSONL -> turns + `SessionMeta` (tools, compactions, timeline, latency, fileChurn, apiRequests, skills, artifacts, ...).
- `cache.ts` — better-sqlite3 cache (`cache.db`), mtime+size change detection, `loadCachedMeta`, `SCHEMA_VERSION`.
- `aggregator.ts` — `analyze()`: scan + parse + aggregate into projects/sessions/totals. `progress.ts` — scan progress state (`getScanProgress`, `beginScan`/`endScan`) behind the UI splash.
- `cost.ts` — model pricing/cost math; imports types only (bundled client-side via the `@claude-analyzer/analyzer/cost` subpath).
- `prompt-cost.ts` — `promptCostsBySession`, `filterSessions`, `clipSessions` (day-window clipping).
- `analytics.ts` — efficiency insights, permission-mode stats, latency, cadence. `reconcile.ts` — cost reconciliation vs `cost-state`.
- Feature builders: `skills.ts`, `artifacts.ts`, `artifact-search.ts` / `artifact-text.ts` (FTS5 artifact text search), `background.ts`, `churn.ts`, `api-requests.ts`, `subagents.ts`, `instruction-loads.ts`, `claude-md.ts`, `memory.ts`, `context-tax.ts`, `injections.ts` (context-injection aggregates), `recommendations.ts`.
- External readers: `history.ts` (history.jsonl search), `stats-cache.ts`, `live-sessions.ts` (session registry).

## Conventions
- A turn is one API response; Claude Code writes one JSONL line per content block, so the parser dedupes by `message.id` (later lines merge into the first).
- Bump `SCHEMA_VERSION` in `cache.ts` whenever the cached `SessionMeta` shape or the parsing semantics change; a mismatch drops and rebuilds the cache. Add a one-line note for the new version in the schema comment block at the top of `cache.ts`. `loadCachedMeta` must default any new field so older rows still load.
- Keep `cost.ts` free of fs/sqlite imports.
- Privacy: persist only what analytics need (counts, hashes, ids, paths, short truncated text such as timeline prompts at 200 chars). Never store full prompt, tool-output or file contents; churn compares edits by hash only. Sole exception: `artifact_text` (cache db, separate from `SessionMeta`) stores searchable artifact text (HTML visible text, edit new_text, file names, and text of published files read from disk at parse time; 200 KB/version cap, disk reads bounded and restricted to publish_files paths, see `artifact-disk.ts`) for artifact search; keep it local and out of `SessionMeta`/API payloads except as short snippets.

## Env overrides
`CLAUDE_DATA_DIR` (projects dir), `CLAUDE_HOME_DIR`, `CLAUDE_HISTORY_FILE`, `CLAUDE_JOBS_DIR`, `CLAUDE_SESSIONS_DIR`, `CLAUDE_STATS_CACHE_FILE`, `CLAUDE_ANALYZER_CACHE_DIR` (cache location), `CLAUDE_ANALYZER_SCAN_DELAY_MS` (artificial scan delay for splash testing), `CLAUDE_ANALYZER_ARTIFACT_DISK=0` (skip reading published artifact files from disk). The demo runner sets all of these.

## Tests
`npm test -w packages/analyzer` (builds, then `vitest run --coverage`). Tests in `test/*.test.ts` build small JSONL fixtures in temp dirs (`mkdtempSync`) rather than checked-in files. Add a test with every parser or analytics change.
