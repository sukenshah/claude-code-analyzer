# Claude Code Usage Analyzer

Local app to inspect Claude Code JSONL session logs for token usage and cost per session, per prompt, and per project.

## Working Style
- Feature roadmap and status live in `docs/ROADMAP.md`. Update the item's Status and Log when work starts, ships, or finds something notable.

## Exploration Discipline
- Before running multiple bash/Read commands to explore, state your hypothesis and the minimum commands needed
- If the user asks for analysis based on existing context, answer from context first — do not re-read files unless necessary

## Project Memory MCP
- ALWAYS use the project-memory MCP tools to list/save insights — do NOT query the DB directly or use ToolSearch
- If project-memory MCP tools are unavailable, STOP and report the server health issue rather than attempting workarounds
- After adding a new tool to an MCP server, the server MUST be reloaded before the tool can be used

## Architecture

```
packages/analyzer/   Core JSONL parser + SQLite cache (~/.claude-analyzer/cache.db)
packages/mcp/        MCP server (23 tools, stdio transport)
next-app/            Next.js app — API routes + React UI (localhost:3737)
```

## Running the app

```bash
# Install all deps
npm install

# Build everything
npm run build

# Start the Next.js dev server (single command)
npm run dev
# → http://localhost:3737
```

## MCP server

The `usage-analyzer` MCP is registered in `.mcp.json`. After `npm run build:mcp`, it's available as MCP tools in this project.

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

### Available MCP tools
- `get_usage_summary` — total tokens + cost, filterable by project and days
- `get_project_breakdown` — all projects ranked by cost/tokens/sessions
- `get_session_list` — sessions for a project
- `get_session_detail` — per-turn breakdown for a session
- `get_spend_trend` — daily burn rate, week-over-week, projected monthly spend
- `get_model_breakdown` — cost/token share per model + cross-model cost simulator
- `get_session_quality` — success rate, friction, distributions, feature adoption, friction notes (reads facet/session-meta files)
- `get_compaction_stats` — compaction frequency, tokens lost, triggers, compacted-vs-not cost
- `get_context_limit_stats` — context-limit hits, CLAUDE.md token cost per session, top offending sessions
- `get_active_sessions` — currently-running sessions from the session registry (pid liveness, busy/idle, ended/crashed), falling back to JSONL mtime within threshold
- `get_efficiency_insights` — cache-miss waste, thinking drops & cache rebuilds, latency breakdown, subagent cost share, model switching, turn cadence, temporal usage, ephemeral TTL split, hook overhead, queued messages
- `get_productivity_roi` — $/commit, $/file, $/100 lines, lines/$, $/active-minute, tool reliability, spend by goal category
- `get_subagent_analytics` — subagent cost by type, requested vs actual model, mismatches, no-finished-flag agents, top agents (reads agent `.meta.json`)
- `get_cost_reconciliation` — computed cost vs Claude Code's self-reported cost (cost-state), per model and per session drift
- `get_skill_analytics` — skill/plugin ROI: invocations, cost of prompts that used each skill, plugin rollup, skill-listing context overhead, listed-but-never-invoked skills
- `search_prompt_history` — search everything typed to Claude Code (history.jsonl) by text/regex, project, days; hits link to the session and prompt cost
- `get_artifact_analytics` — artifact tracking: published pages/docs per session, versions, cost of the prompts that produced them
- `get_memory_overview` — auto-memory per project: counts by type, token size, index tokens per session, dead links / unindexed memories
- `get_background_tasks` — background shell/agent tasks (status, success rate, duration), scheduled fires, ~/.claude/jobs, cost of task-notification/scheduled prompts
- `get_long_term_history` — daily/monthly token history from the stats cache merged with JSONL days, each marked by source
- `get_code_churn` — per-file edits, prompts, snapshot versions, reverts and prompt cost; thrash files; file-history dir stats
- `get_api_request_stats` — api-request shape/routing: requests by model/route/effort/beta, request-size proxies, requested-vs-actual model mismatches
- `refresh_cache` — re-scan JSONL files


## Skill

`/usage-report` — invoke from any Claude Code session to get a cost report. Requires the `usage-analyzer` MCP to be configured.

## Data sources

JSONL files read from `~/.claude/projects/`. Cache stored at `~/.claude-analyzer/cache.db`. Only changed files (by mtime + size) are re-parsed on subsequent runs.

## Glossary

- **Auto memory**: notes Claude Code saves per project in `~/.claude/projects/<key>/memory/*.md` (YAML frontmatter: `name`, `description`, `type` top-level or under `metadata`, optional `originSessionId`), indexed by `MEMORY.md`. The index is loaded into every session; topic files are read on demand. Parsed by `readProjectMemory`.
- **Background task**: a shell command or agent Claude Code runs in the background, tracked by `task_status` attachments (`taskId`, `taskType`, `status`, `description`) and stored deduped by id as `SessionMeta.backgroundTasks` (kind shell/agent, latest status, start/end, duration). Its completion often starts a `task_notification`-origin prompt; cost is attributed through those prompts.
- **API request shape**: `api-request` (params: requested model, betas, max_tokens, thinking, effort, context_management; `shapeHash`), `api-request-shape` (system blocks + tool definitions keyed by hash, source of tool-count/char size proxies) and `api-request-route` (provider/credential) records. Aggregated as `SessionMeta.apiRequests`; there is no requestId join to turns, so requested-vs-actual model pairs each request with the next new response in the file.
- **Cache efficiency**: ratio of cache-read tokens to total input tokens for a session; higher means cheaper per-token cost, driven by prompt caching and CLAUDE.md size.
- **Cache-miss waste**: dollars lost when tokens that should have hit the prompt cache were re-billed at the cache-write rate instead of the cache-read rate; sourced from per-turn `message.diagnostics.cache_miss_reason` and grouped by invalidation reason (e.g. `tools_changed`).
- **Cost reconciliation**: comparison of the analyzer's token-priced cost with Claude Code's own `cost-state` figure (per-model `modelUsage` tokens incl. 5m/1h cache-write split, and `costUSD`). `cost-state` is cumulative per `startTime` segment, so a session's reported cost sums the last record of each segment. A resumed process may restore the last flushed record and keep its `startTime`, so one segment can span several processes (a Claude Code version change marks a new process). Coverage windows: `[startTime, first flush]`, then for each later flush `[max(previous flush, current process start), flush]` (adjacent windows merged). Turns inside no window — a still-running process, or one that crashed or exited without flushing — are the "unreported tail", not drift. `hasUnknownModelCost` on a record (`ReportedCost.unknownModelCost`) means Claude Code priced some model at a fallback rate, so its reported cost is unreliable. Computed per session by `reconcileSession` (used by `buildCostReconciliation` and the session API).
- **CLAUDE.md overhead**: token cost that instruction files add to every session's context. Two figures: the *estimate* (project CLAUDE.md files read from disk, char count via `CHARS_PER_TOKEN` (3.5)) and the *actual* (what Claude Code logged as loaded, see Instruction load). Actual is preferred; the disk estimate is the fallback when no loads were logged, and the per-project delta between them is reported by `buildInstructionLoadAnalytics`.
- **Compaction quality**: per-`CompactEvent` health signals (schema v15): `idle` (Claude Code's "Compacted while idle" notice, i.e. user away before cache expiry) vs mid-work; files re-attached after the boundary, `reattachedFiles`/`reattachedTokens` from `file` attachments (size via `CHARS_PER_TOKEN`) and `reattachedRefs` from path-only `compact_file_reference` attachments (no size recorded); collected until the first assistant line after the boundary. `buildCompactionQuality` adds post-compaction cost (first 3 main turns) and rebuild cost (cache-write cost of the first).
- **Code churn**: per-file edit activity in `SessionMeta.fileChurn` (top 200 files): successful Edit/Write/MultiEdit/NotebookEdit calls, distinct prompts, `file-history-snapshot` backup versions, and reverts (an Edit whose old/new text is the inverse of an earlier one, or a Write restoring earlier content; compared by hash only). *Thrash* = any revert, or 5+ edits over 3+ prompts. Cost is that of the whole prompts that edited the file (`promptCostsBySession`), so rows overlap.
- **Compaction**: automatic context-window compression triggered when context fills; each `CompactEvent` records trigger, tokens before/after, and duration. Treated as context-management friction.
- **Context-limit hit**: a session event where the context window maxed out ("you've hit your limit"); counted per session as a difficulty/overhead signal.
- **Efficiency insights**: the turn-derived analytics bundle (cache-miss waste, thinking drops, latency breakdown, subagent cost share, model switching, turn cadence, temporal usage, ephemeral TTL split, hook overhead, queued messages) computed by `buildEfficiencyInsights` and surfaced on the `/efficiency` page.
- **Ephemeral cache TTL**: the time-to-live bucket (5-minute vs 1-hour) a cache-creation token was written under. Priced separately: 5-minute writes at 1.25x input, 1-hour writes at 2x input.
- **Entrypoint**: how a session was started (e.g. CLI command, a specific skill), extracted into session metadata for classification.
- **Latency breakdown**: where agent time goes, stored as `SessionMeta.latency = { main, subagent }` (each a `LatencyPart`). Main-thread files and subagent files are kept apart because subagents run in parallel with the main thread. Per part: `thinkingMs` (sum of `thinkingDurationMs` on thinking-block lines), `toolInputStreamMs` (sum of `toolInputStreamMs` on tool_use lines; the model writing tool arguments), `toolExecMs` (summed per call: timestamp of the user line carrying a `tool_result` minus the assistant line carrying its `tool_use`, matched by id, with per-tool count/total/max in `toolExecByTool`) and `toolExecWallMs` (wall-clock union of those intervals within a file, so parallel calls count once). Negative deltas and gaps over 30 minutes (session breaks, resumed sessions) are dropped and counted in `toolExecIgnored`. Shares use the main thread only and only sessions that have `turnDurationsMs` (`coveredSessions`; others are counted in `uncoveredSessions`): thinking, streaming and `toolExecWallMs` as % of summed `turnDurationsMs`. They overlap only approximately (thinking and streaming happen inside API time), and tool exec includes permission/question waits. Subagent time is reported separately and is not part of the shares. The per-tool table sums per-call time across main and subagents, so parallel calls overlap there. Claude Code's own `reportedCost` API/tool split is shown alongside. Surfaced as `EfficiencyInsights.latency`.
- **Prompt history**: `~/.claude/history.jsonl` (override `CLAUDE_HISTORY_FILE`), one line per message typed in the CLI (`display`, `timestamp` ms, `project` cwd, `sessionId`). `searchPrompts` matches text and links each hit to a session (explicit `sessionId`, else same project + time range) and, via the nearest `timeline` prompt event within 2 minutes, to a `promptId` and its cost. Project key = cwd with every non-alphanumeric char replaced by `-`.
- **Hook overhead**: total count, failure count, and wall-clock time added by lifecycle hooks, aggregated from `hook_success` / `hook_non_blocking_error` / `async_hook_response` attachment records plus `system/stop_hook_summary` records for Stop hooks (count and errors only, no duration).
- **Facet**: session-quality data Claude Code writes to `~/.claude/usage-data/facets/` — outcome, helpfulness, session type, friction types, primary success, summary. Source for all quality metrics.
- **Feature adoption**: share of sessions that used a given Claude Code capability (subagents, MCP tools, web search/fetch); an ecosystem-maturity metric.
- **Friction**: a quality dimension capturing impediments hit during a session (tooling, UX, refusals), tracked as friction counts + detail from facets.
- **Helpfulness**: a subjective Claude-helpfulness rating pulled from facets (`claude_helpfulness`), complementing Outcome as a perceived-value signal.
- **Instruction load**: one injection of an instruction/memory file into context, recorded per session as `SessionMeta.instructionLoads` (`path`, `kind` CLAUDE.md/CLAUDE.local.md/memory/rules/other, `scope` user/project/ancestor/local/managed/nested/memory, `trigger`, `chars`, estimated `tokens`, `isSubagent`, repeat `count`). Sources: `attachment` records of type `instructions` (initial list at session/subagent start, or re-sent on `compaction`/`session_start`; file types `Project`, `AutoMem`, ...) and `nested_memory` (a CLAUDE.md loaded on demand when Claude enters a subdirectory; trigger `nested`). Repeats of the same (path, trigger, thread) are deduped with a count. Per-session actual tokens count main-thread loads only.
- **Interruption**: a user interrupting Claude mid-session, counted from session-meta as an interaction-friction signal.
- **Model breakdown**: cost/token share per model plus a cross-model cost simulator ("what if this ran on Sonnet instead").
- **Outcome**: a session's goal achievement, one of `fully_achieved` / `mostly_achieved` / `partially_achieved` / `not_achieved` / `unclear_from_transcript`; `fully`+`mostly` count as ACHIEVED for success rate.
- **Permission-mode timeline**: `SessionMeta.permissionTimeline` (`{ts, mode, source}`, consecutive duplicates dropped, max 200) built from `permission-mode` records, per-user-line `permissionMode` and `auto_mode` attachments; `command_permissions` attachments are only counted (`commandPermissionEvents`, no mode). `buildPermissionModeStats` attributes each turn's cost to the mode active at its timestamp (active time = gaps up to 30 min), surfaced in `EfficiencyInsights.permissionModes`.
- **Permission mode**: the permission-handling mode active during a session (e.g. allow/prompt/deny), captured in session metadata.
- **Queued message**: a `queue-operation` enqueue record whose content is user-typed — the user queued a message while Claude was still working; an impatience/parallel-intent signal. Enqueues carrying `<task-notification>` or `<agent-message>` content are counted separately as system messages; `absorbed_mid_turn` removals are reported as mid-turn steering.
- **Prompt**: one unit of work identified by `promptId` — everything Claude did (API turns, tool calls, subagent turns) in response to one incoming message. Basis for cost per prompt.
- **Prompt origin**: who started a prompt — `human` (typed), `peer` (another agent/session), `task_notification` (background task finished), `scheduled`, `coordinator`, `auto_continuation`. Subagent turns inherit the origin of their parent prompt.
- **Context size**: tokens sent on one turn = input + cache-read + cache-write. Bucketed to show how cost per turn grows as a session gets longer.
- **Effort**: the reasoning effort level recorded on each assistant turn (`low`…`max`); used to split spend by effort.
- **Permission decision**: per tool call, whether it was auto-approved by config, manually approved by the user, or rejected.
- **Bash health**: Bash calls that timed out or produced output too large to keep inline.
- **Project**: a top-level grouping = one Claude Code workspace/directory; aggregates its sessions and tracks cost, CLAUDE.md files, and context-limit hits. Project key derived from the `~/.claude/projects/` directory name.
- **Scheduled fire**: one firing of a scheduled/cron task, from a `system/scheduled_task_fire` record (`SessionMeta.scheduledFires`); the prompt it starts has origin `scheduled`. Jobs themselves are listed from `~/.claude/jobs/<id>/state.json` (`CLAUDE_JOBS_DIR` overrides) by `readScheduledJobs`.
- **Session registry**: Claude Code's `~/.claude/sessions/<pid>.json` files (pid, sessionId, startedAt/updatedAt, status `busy`/`idle`, kind, entrypoint, version, cwd). A file whose pid is dead (`process.kill(pid, 0)`) is an ended or crashed session. Read by `readLiveSessions` (override dir with `CLAUDE_SESSIONS_DIR`) and joined to JSONL by sessionId for cost so far.
- **Session**: one conversation context within a project; aggregates turns and session-level metrics (compaction events, limit hits, subagent presence).
- **ROI (return on investment)**: spend reframed as value delivered — cost per commit, per file modified, per 100 lines changed, lines per dollar, and cost per active minute; computed by joining session-meta activity counts with parsed cost.
- **Session quality**: the composite of success rate, friction, interruptions, outcome/helpfulness distributions, and feature adoption derived from facet + session-meta files.
- **Session timeline**: `SessionMeta.timeline`, a time-ordered list of `TimelineEvent`s telling a session's story: `recap` (system `away_summary` text Claude Code writes when the user returns), `title` / `custom_title` / `agent_name` (recorded when the value changes; those records carry no timestamp, so they take the latest preceding record's), `compaction` (copied from `CompactEvent`), `prompt` (first user-typed or peer/notification line per `promptId`, text truncated to 200 chars; subagent files and `isMeta` lines excluded, capped at 300) and `segment` (a `cost-state` process start, i.e. a resume). Shown on the session page as "Session story" and as a short section in `get_session_detail`.
- **SessionMeta**: metadata parsed from a session log's headers — AI title, entrypoint, git branch, permission mode, version, MCP tools, tool-call counts, compaction events, limit-hit count.
- **Artifact tracking**: `SessionMeta.artifacts` (merged by slug, or URL when only the short id was seen), built by `buildArtifactAnalytics` and shown on `/efficiency` plus a per-session list. Sources: `mcp__claude-artifacts__*` tool_use calls (`publish_version`/`publish_files` = publish, `edit_version` = edit, `create_from_type` = create; each successful call is one version, slug/url read from the tool_result since create_from_type's input `slug` is the type), `Artifact` tool opens, and `frame-link` records carrying a `frameUrl`; titles also from `artifact-comment-monitor`. Cost = turn costs (incl. subagents) of the distinct prompts that touched the artifact; overlaps across artifacts, `totalCost` is de-duplicated.
- **Skill analytics**: skill/plugin ROI from `SessionMeta.skills`, built by `buildSkillAnalytics` and shown on `/efficiency`. Invocations come from `Skill` tool calls (`source: tool`) and `invoked_skills` attachments (`source: attachment`, a cumulative snapshot re-sent after compaction, so counted once per session+skill and only when no tool call exists, e.g. slash commands). Plugin is the prefix of `plugin:skill`, else `builtin`/`user`. Skill cost = turn costs (incl. subagents) of the distinct prompts (`promptId`) that invoked it; overlaps across skills. The `skill_listing` attachment is the available-skills list in context: overhead = largest listing chars / `CHARS_PER_TOKEN` per session, priced as cache-write once + cache-read per later turn; listed-never-invoked comes from its `names`.
- **Spend trend**: daily burn rate with week-over-week change and projected monthly spend.
- **Stats cache**: Claude Code's `~/.claude/stats-cache.json` (`dailyActivity` message/session/tool-call counts, `dailyModelTokens` tokens per model per day, no cost). Can cover days older than retained JSONL logs; read by `readStatsCache` (override with `CLAUDE_STATS_CACHE_FILE`) and merged with JSONL days by `buildLongTermHistory`, each day marked `stats-cache`, `jsonl` or `both`. Timezone caveat: stats-cache dates are assumed to be local-time days while JSONL days are UTC (`timestamp.slice(0,10)`), so a day near midnight can land on adjacent dates in the two sources; not reconciled.
- **Subagent analytics**: per-subagent stats joining each `agent-<id>.meta.json` (agentType, description, requested `model`, `pickedEffortModel`, `requestShape`, `finished`) with that agent's turns. *Model mismatch*: a concrete requested model (alias like `sonnet` or full id) not contained in any model the agent actually used (`inherit`/absent never mismatch). *No finished flag*: meta lacks `finished: true` — unknown (older version or never finished), not "failed".
- **Subagent**: a task-agent spawned within a session (`isSubagent` / `agentId` on turns); its turns roll up to the parent session.
- **Subagent cost share**: the fraction of a session's (or the global) spend and tokens attributable to subagent turns vs the main thread.
- **Turn cadence**: the wall-clock gap between consecutive main turns within a session (median / p90), with gaps over 30 minutes excluded as session breaks rather than latency.
- **Turn**: one API response (assistant message) within a session, de-duplicated by `message.id` — Claude Code writes one JSONL line per content block, each repeating the same usage. The atomic record carrying model, token usage, cost, thinking tokens, and subagent attribution. Not the same as a user prompt.
- **Turn duration**: wall-clock time Claude worked on one user prompt, from `system/turn_duration` records (median / p90 / total); measured, unlike Turn cadence which is inferred from gaps.
- **Thinking drop**: a `thinking_drop` attachment logged when Claude Code's request prefix changes (history edited, system prompt or tools changed) and earlier thinking blocks are discarded; the next API response must rebuild the cached prompt at the cache-write rate. Joined by `requestId` to that response, with estimated waste = cache-write minus cache-read rate on the rebuilt tokens, grouped by `clientChange.kinds`.
- **Thinking share**: fraction of output tokens spent on thinking (`usage.output_tokens_details.thinking_tokens`), with estimated cost at each turn's output rate.
- **Tool reliability**: per-tool call count and error rate from `tool_result.is_error` in the logs, plus permission denials by kind (`toolDenialKind`).
- **API error**: a synthetic assistant message reporting a failed request (connection drop, rate limit, server error); counted per session, never a Turn.
