# Claude Code Usage Analyzer

Local app to inspect Claude Code JSONL session logs for token usage and cost per session, per prompt, and per project.

## Working Style
- Feature roadmap and status live in `docs/ROADMAP.md`. Update the item's Status and Log when work starts, ships, or finds something notable.
- Commit each finished roadmap item to `main`; never push unless asked.
- Never commit `next-app/tsconfig.tsbuildinfo` (build artifact that shows as modified).

## Exploration Discipline
- Before running multiple bash/Read commands to explore, state your hypothesis and the minimum commands needed
- If the user asks for analysis based on existing context, answer from context first — do not re-read files unless necessary

## Project Memory MCP
- ALWAYS use the project-memory MCP tools to list/save insights — do NOT query the DB directly or use ToolSearch
- If project-memory MCP tools are unavailable, STOP and report the server health issue rather than attempting workarounds
- After adding a new tool to an MCP server, the server MUST be reloaded before the tool can be used

## Architecture

```
packages/analyzer/   Core JSONL parser + SQLite cache (~/.claude-analyzer/cache.db) + analytics builders  (see its CLAUDE.md)
packages/mcp/        MCP server (26 tools, stdio transport)                                             (see its CLAUDE.md)
next-app/            Next.js app — API routes + React UI (localhost:3737)                              (see its CLAUDE.md)
scripts/demo/        Synthetic Claude Code data generator + runner (npm run demo)
docs/                ROADMAP, DESIGN_SYSTEM, GLOSSARY, UX_AUDIT, EFFICIENCY_MAP
```

UI information architecture (sidebar): Overview (`/`), Sessions (`/sessions`, plus `/session/[id]`, `/project/[key]`), Spend (`/spend`), Context & Memory (`/context`), Agents & Automation (`/agents`), Time & Activity (`/time`), Quality & Output (`/quality`), Prompt history (`/history`), Plans (`/plans`), Claude insights (`/insights`), About & help (`/info`). Old `/efficiency`, `/compaction`, `/context-limit` redirect (next.config.ts) to `/spend`, `/context?tab=compaction`, `/context?tab=limits`.

## Running

```bash
npm install
npm run build            # analyzer -> mcp -> next-app
npm run dev              # Next.js dev server -> http://localhost:3737
npm run demo             # synthetic data, isolated cache + dist -> http://localhost:3738 (PORT=… to change)
npm test -w packages/analyzer   # builds, then vitest run --coverage
npm test -w packages/mcp        # same for the MCP package
npx vitest run next-app/test     # from repo root; next-app unit tests (markdown.test.ts)
```

## Data sources

JSONL files read from `~/.claude/projects/`. Cache stored at `~/.claude-analyzer/cache.db`. Only changed files (by mtime + size) are re-parsed on subsequent runs. Other inputs: facets/session-meta under `~/.claude/usage-data/`, `history.jsonl`, `stats-cache.json`, `~/.claude/sessions/`, `~/.claude/jobs/`. Path overrides are listed in `packages/analyzer/CLAUDE.md`.

## MCP server

The `usage-analyzer` MCP is registered in `.mcp.json`. After `npm run build:mcp` (and reconnecting via `/mcp`), it's available as MCP tools in this project.

To use from another project, add to their `.mcp.json`:
```json
{
  "mcpServers": {
    "usage-analyzer": {
      "command": "node",
      "args": ["<COMPLETE_PATH_PARENT_DIRECTORY_OF_THE_REPO>/claude-code-analyzer/packages/mcp/dist/index.js"]
    }
  }
}
```

### Available MCP tools (25, defined in `packages/mcp/src/tools.ts`)
- `get_usage_summary` — total tokens + cost, filterable by project and days
- `get_project_breakdown` — all projects ranked by cost/tokens/sessions
- `get_session_list` — sessions for a project
- `get_session_detail` — per-turn breakdown for a session
- `get_spend_trend` — daily burn rate, week-over-week, projected monthly spend
- `get_model_breakdown` — cost/token share per model + cross-model cost simulator
- `get_session_quality` — success rate, friction, distributions, feature adoption, friction notes (facets/session-meta)
- `get_compaction_stats` — compaction frequency, tokens lost, triggers, compacted-vs-not cost
- `get_context_limit_stats` — context-limit hits, CLAUDE.md token cost per session, top offending sessions
- `get_active_sessions` — currently-running sessions from the session registry, falling back to JSONL mtime
- `get_efficiency_insights` — cache-miss waste, thinking drops, latency, subagent share, model switching, cadence, temporal usage, TTL split, hook overhead, queued messages
- `get_productivity_roi` — $/commit, $/file, $/100 lines, lines/$, $/active-minute, tool reliability, spend by goal
- `get_subagent_analytics` — subagent cost by type, requested vs actual model, mismatches, top agents
- `get_cost_reconciliation` — computed cost vs Claude Code's self-reported cost, per model and per session drift
- `get_skill_analytics` — skill/plugin ROI, listing overhead, listed-but-never-invoked skills
- `get_context_tax` — injected-context overhead (hooks per plugin/event, tool listings, MCP instructions, agent/skill listing, CLAUDE.md): tokens + cost per source/session/prompt
- `search_prompt_history` — search `history.jsonl` by text/regex, project, days; hits link to session and prompt cost
- `search_artifacts` — search artifacts by title/slug/project/session/producing prompts/content (FTS or regex), snippets with version, cost
- `get_artifact_analytics` — published artifacts per session, versions, cost of producing prompts
- `get_memory_overview` — auto-memory per project: counts by type, token size, dead links / unindexed memories
- `get_background_tasks` — background shell/agent tasks, scheduled fires, ~/.claude/jobs, notification-prompt cost
- `get_long_term_history` — daily/monthly token history from stats cache merged with JSONL days
- `get_code_churn` — per-file edits, prompts, snapshot versions, reverts; thrash files
- `get_api_request_stats` — api-request shape/routing, request-size proxies, requested-vs-actual model mismatches
- `get_recommendations` — ranked dollar-quantified savings actions (subagent model, unused skills/MCP, hooks, CLAUDE.md, idle compactions, cache misses, long sessions) with confidence and assumptions
- `refresh_cache` — re-scan JSONL files

Adding a tool: see `packages/mcp/CLAUDE.md`; also update this list and README.

## Skill

`/usage-report` — invoke from any Claude Code session to get a cost report. Requires the `usage-analyzer` MCP to be configured.

## Glossary

Full glossary: `docs/GLOSSARY.md`. Essentials:
- **Turn**: one API response (assistant message), de-duplicated by `message.id`; the atomic record carrying model, usage and cost.
- **Prompt**: one unit of work identified by `promptId` — everything Claude did in response to one incoming message.
- **Session**: one conversation context within a project; aggregates turns, compactions, limit hits, subagents.
- **Project**: one Claude Code workspace directory (key = `~/.claude/projects/` dir name); aggregates its sessions.
- **Subagent**: a task-agent spawned within a session (`isSubagent`/`agentId`); its turns roll up to the parent session and prompt.
- **Cost reconciliation**: analyzer-computed cost vs Claude Code's `cost-state`, summed per process segment; uncovered turns are "unreported tail", not drift.
- **Compaction**: automatic context-window compression, recorded as a `CompactEvent` (trigger, tokens before/after).
- **Instruction load**: one injection of a CLAUDE.md/memory/rules file into context, from `instructions`/`nested_memory` attachments.
- **Facet**: session-quality data in `~/.claude/usage-data/facets/` (outcome, helpfulness, friction); source of all quality metrics.
- **Cache efficiency**: cache-read tokens / total input tokens; higher means cheaper per token.
