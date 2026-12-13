# Roadmap

Source of truth for planned features and their status. Update the **Status** column
whenever an item moves; add a dated line to the item's **Log** when something notable happens.

Status values: `todo` · `in-progress` · `done` · `blocked` · `dropped`

Order within a phase is the implementation order.

All features read local files under `~/.claude/` only. Several record formats are
undocumented and change between Claude Code versions — every new parser must tolerate
missing fields and unknown values. Never export or transmit account/org ids, prompt
text, or memory content.

---

## Phase 1 — High value, data already in logs

| #   | Feature | Status | Data source |
|-----|---------|--------|-------------|
| 1.1 | Cost reconciliation vs Claude Code's own figures | done | JSONL `cost-state` |
| 1.2 | Memory explorer | done | `projects/<key>/memory/*.md`, `MEMORY.md` |
| 1.3 | Thinking-drop & cache-break forensics | done | JSONL `attachment/thinking_drop` |
| 1.4 | Subagent analytics | done | `projects/<key>/<session>/subagents/*.json` |
| 1.5 | Latency breakdown | done | assistant `thinkingDurationMs`, `toolInputStreamMs`; `cost-state` durations |

### 1.1 Cost reconciliation
Show Claude Code's self-reported session cost next to our computed cost; flag drift.
- `cost-state` records carry `totalCostUSD`, `totalAPIDuration`, `totalToolDuration`,
  `totalDuration`, `totalLinesAdded/Removed`, `modelUsage{model: {costUSD, tokens…}}`.
- Values are **cumulative per process** (`startTime`) and **reset on resume**. Session
  total = sum over `startTime` segments of the last record in each segment.
- Only present in main session files (not subagent files), and only in newer versions —
  older sessions have no reported cost (show "n/a", exclude from drift stats).
- Acceptance: per-session reported vs computed cost + delta % (session page, MCP);
  global reconciliation summary with per-model deltas; sessions over a drift threshold listed.
- Log:
  - 2026-12-13: verified cumulative/reset semantics on local data (session with 2 segments: $366.63 + $461.64).
  - 2026-12-13: shipped. Parser `reportedCost` in SessionMeta (cache schema v4), `buildCostReconciliation`
    (`packages/analyzer/src/reconcile.ts`), MCP `get_cost_reconciliation`, `/api/reconciliation`,
    Efficiency page section, session-page stat. Turns after the last cost-state flush are excluded
    (`coveredThrough`) and reported as "unreported tail". UI checked by HTTP only, not in a browser.
  - 2026-12-13: first results on local data — 4 sessions compared, computed $1,027 vs reported $945 (+8.7%).
    3 of 4 sessions within ±5.4%. Findings to follow up (not fixed):
    - Uncached input tokens: we see ~0, Claude Code reports millions (Haiku 6.9M) → side requests
      absent from transcripts (titles, classifiers). Haiku reported $1.33 vs computed $0.10.
    - Cache writes: we count 17–21% more than reported for Opus/Sonnet. Not duplicate turns (checked).
    - `claude-fable-5-2`: fewer tokens than reported yet +30% cost → pricing table entry likely wrong.
    - Process crashes without a final flush leave a small unreported gap between segments.
  - 2026-12-13 (F.1): Claude Code's per-model `costUSD` reproduces exactly from its own `modelUsage` tokens at our table's rates (input, output, cache read, 5m write 1.25x, 1h write 2x input; thinking tokens are inside outputTokens, not billed separately; no long-context tier). The Fable gap was Claude Code 2.1.319 pricing an unknown model at a fallback (`hasUnknownModelCost`), now flagged.
  - 2026-12-13 (F.2): cache-write over-count was a process that exited without a cost-state flush inside a startTime segment that a later
    process restored (see F.2). After the fix: overall -3.79% (computed $998.73 vs reported $1,038.05; unreported tail $139.83), Opus -4.94%,
    Sonnet -9.96%, Fable +30.4% (2.1.319 fallback pricing, flagged), Haiku -90% (side requests). Residual under-count: subagent transcripts from
    Claude Code 2.1.295–2.1.306 mostly keep only the stream-start usage (stop_reason null, output ≤10 tokens), so their output tokens are lost;
    plus side requests (titles, classifiers) absent from transcripts. Neither is recoverable from the logs.

### 1.2 Memory explorer
- Render each memory file (frontmatter `name`, `description`, `metadata.type`), age, size.
- `[[link]]` graph across memories; flag dead links and orphan files not in `MEMORY.md`.
- Token cost of `MEMORY.md` index loaded per session.
- Extends existing `/api/projects/[key]/memory` (currently sizes only).
- Log:
  - 2026-12-13: shipped. `readProjectMemory` (`packages/analyzer/src/memory.ts`) parses both frontmatter
    styles (`metadata.type` nested or top-level `type`), both index locations (`<key>/MEMORY.md` older
    layout, `<key>/memory/MEMORY.md`), `[[links]]` resolved by file slug or frontmatter name. Project page
    "Auto Memory" card replaced by an explorer: type filters, search, expandable bodies, links in/out,
    origin-session link, issues list. MCP `get_memory_overview`. Graph is shown as in/out link chips, not a
    drawn graph (YAGNI until asked). UI checked by HTTP only.
  - 2026-12-13: real data — 49 memories across 6 projects; types seen beyond the documented four:
    `learning`, `mistake`. No dead links. earth-maps-portal has two index files that disagree
    (3 vs 6 entries). Index links to source files (not memories) are ignored, not flagged.

### 1.3 Thinking-drop & cache-break forensics
- `thinking_drop`: `newlyDropped.reason` (e.g. `prefix_mismatch`), `blockCount`,
  `clientChange.kinds` (`systemPromptChanged`, `messagesHistoryChanged`), model, querySource.
- Join with existing cache-miss waste on the Efficiency page: what client change caused the break.
- Log:
  - 2026-12-13: shipped (Sonnet subagent, verified in main thread). Drops joined to the paying turn via
    top-level `requestId` (26/26 on real data). `SessionMeta.thinkingDrops`, cache schema v5,
    `EfficiencyInsights.thinkingDrops`, MCP section in `get_efficiency_insights`, Efficiency page card.
  - 2026-12-13: real data — 26 drops in 2 sessions, 373 thinking blocks dropped, 2.79M cache-write tokens
    rebuilt, est. waste $16.15. `messagesHistoryChanged` drives 25 of 26 ($15.76). Waste estimate treats the
    whole rebuild turn's cache write as avoidable, so it is an upper bound.

### 1.4 Subagent analytics
- Per agent: `agentType`, `description`, `model` requested vs `pickedEffortModel`,
  `spawnDepth`, `requestShape` (background), `finished`.
- Cost by agent type, unfinished-agent waste, depth tree, model-routing mismatch.
- Log:
  - 2026-12-13: scope cut — spawnDepth is always 1 on real data, so no depth tree.
  - 2026-12-13: shipped (Sonnet subagent, verified in main thread). `agent-<id>.meta.json` read fresh each
    analyze (not cached) into `AnalysisResult.subagents`; `buildSubagentAnalytics`; MCP
    `get_subagent_analytics`; `/api/subagents`; Efficiency page card; session page shows type, requested
    model and description per subagent.
  - 2026-12-13: real data — 532 agents, $401.18. general-purpose 522 ($394.95). Requested model always
    matched the model that ran (0 mismatches). 75 agents ($64.91) have no `finished` flag — unknown, not failed.

### 1.5 Latency breakdown
- Thinking time vs tool-input streaming vs tool execution vs API time, per session and global.
- Log:
  - 2026-12-13: shipped (Sonnet subagent, verified in main thread). `SessionMeta.latency` (cache schema v6):
    thinking / tool-input streaming sums from top-level `thinkingDurationMs` / `toolInputStreamMs`; tool
    execution derived from tool_use → tool_result timestamps (negative or > 30 min ignored).
    `EfficiencyInsights.latency`, MCP section, Efficiency "Where Time Goes" card, session-page Time row.
  - 2026-12-13: real data — 161h of prompt wall time: thinking 12.8h (8%), tool-input streaming 10.9h (7%),
    tool execution 94.3h (59%, upper bound: includes permission/question waits). Bash dominates (86.8h,
    15.5K calls, avg 20s). Claude Code's reported wall time (1398h, 4 sessions) includes idle time.

---

## Phase 2 — New surfaces

| #   | Feature | Status | Data source |
|-----|---------|--------|-------------|
| 2.1 | Session timeline & recaps (was #6) | done | `system/away_summary`, `ai-title`, `custom-title`, `agent-name`, `last-prompt` |
| 2.2 | Skill & plugin ROI (was #7) | done | `attachment/invoked_skills`, `skill_listing` |
| 2.3 | Real CLAUDE.md load tracking (was #8) | done | `attachment/nested_memory`, `instructions` |
| 2.4 | Artifact tracking (was #10) | done | `frame-link`, `artifact-*` ledgers |
| 2.5 | Prompt history search (was #11) | done | `~/.claude/history.jsonl` |
| 2.6 | Background tasks & scheduling (was #9) — after 2.5 | done | `attachment/task_status`, `system/scheduled_task_fire`, `session_cron_carry`, `~/.claude/jobs/*` |

---

## Phase 3 — Smaller / niche

| #   | Feature | Status | Data source |
|-----|---------|--------|-------------|
| 3.1 | Compaction quality (idle compaction, re-attached files) | done | `system/informational`, `attachment/compact_file_reference` |
| 3.2 | Code churn / edit thrash | done | `file-history-snapshot/delta`, `~/.claude/file-history/` |
| 3.3 | API request shape & routing | done | `api-request`, `api-request-shape`, `api-request-route` |
| 3.4 | Live sessions from session registry | done | `~/.claude/sessions/<pid>.json` |
| 3.5 | Long-term history from stats cache | done | `~/.claude/stats-cache.json` |
| 3.6 | Permission-mode timeline | done | `permission-mode`, `attachment/auto_mode`, `command_permissions` |

---

## Phase 4 — UX redesign

Mockups first, as artifacts (pages to view and comment on), then a UI refresh built from the
chosen direction. Starts after Phase 3, or earlier if you want new pages built in the new style.

| #   | Feature | Status | Notes |
|-----|---------|--------|-------|
| 4.1 | UX audit of the current app | done | Pages, navigation, information hierarchy, pain points; inventory of report cards added in Phases 1–3 |
| 4.2 | Mockups of 2–3 design directions | done | Published as artifacts; covers dashboard, project, session, efficiency |
| 4.3 | Chosen direction → design system | done | Tokens (color, type, spacing), components, light/dark, chart style |
| 4.4 | UI refresh implementation | done | All pages migrated to the Ledger design system; legacy CSS and unused components removed (known gaps in the log) |
| 4.5 | First-run splash + scan progress | done | Analyzer reports scan progress (phase, files done/total, current project); `/api/scan-status` starts the scan in the background; `ScanSplash` shows it on first install / cache schema bump; Refresh shows a small spinner |

---

## Phase 5 — Overhead, human edits, recommendations

| # | Feature | Status | Notes |
|---|---|---|---|
| 5.1 | Context tax: fixed per-prompt overhead | done | Size (chars → tokens) and price the context Claude Code injects besides the user prompt: `hook_additional_context` attachments (per hook/plugin source), `deferred_tools_record`/`deferred_tools_delta` (tool listings), `mcp_instructions_delta` (per MCP server), `agent_listing_delta`, plus existing skill-listing and CLAUDE.md/instruction loads. Per session and per source, cache-write once + cache-read per later turn (same model as skill listing). Answers "which plugin/hook/MCP server costs most per prompt". |
| 5.2 | Your edits vs Claude's | done | `edited_text_file` attachments = files the user changed outside Claude mid-session. Count per session/file, join with code churn (files Claude edited then the user touched), time-after-Claude-edit. Signal of correction/touch-up. Store paths only (no file content). |
| 5.3 | Recommendations with $ impact | done | Turn findings into ranked actions with estimated savings: subagents on a cheaper model (cross-model simulator on subagent turns), CLAUDE.md / context-tax trims, idle compactions, cache-miss waste causes, never-invoked skills listing cost. Shown in Overview "Needs attention" + a Recommendations section; MCP tool `get_recommendations`. |
| 5.4 | Explore `data-flow-records` | done (explored, no build) | Undocumented v1 provenance/information-flow ledger (Claude Code ≥2.1.328): per-tool-call, per-response, touched artifact/session/memory, MCP first-party vs client-configured, plugin/hook events; snapshots repeat earlier records. Partial coverage (~30–70% of tool calls), no timestamps or cost. No high-value insight beyond existing analytics; revisit if documented. Report: `docs/research/data-flow-records.md` |
| 5.5 | Artifact search | done | Search published artifacts (claude-artifacts MCP) by title, slug/url, project, session title, the prompts that produced each version, and stored content. Searchable text lives in a separate FTS5 table in the cache db (`artifact_text`, schema 23), not in `SessionMeta`: publish_version = visible HTML text (cap 200 KB/version), edit_version = new_text pieces, publish_files = served file names only, create_from_type = title. `/artifacts` page (Find group), `/api/artifacts/search`, MCP `search_artifacts` (26 tools). |

## Follow-ups (from shipped items)

| #   | Item | Status | From |
|-----|------|--------|------|
| F.1 | Verify `claude-fable-5-2` pricing against reported per-model cost | done | 1.1 — table correct ($8/$40, read $0.20, write 5m $10 / 1h $16 per claude-api skill). cost-state `modelUsage` carries per-model tokens incl. 5m/1h split + costUSD: on 2.1.322 (4867cc5c, 5b050e11) reported Fable cost = official rates to the cent ($11.0065, $27.1786). The +59% Fable drift in 00ace3a8 is Claude Code 2.1.319, which wrote `hasUnknownModelCost: true` and priced claude-fable-5-2 at Opus 5.5 rates ($4/$20/$0.20, 5m $5, 1h $8 → $43.0635 exactly vs $74.58 official). Fix: parse the flag into `ReportedCost.unknownModelCost` (schema 18), `SessionReconciliation.unknownModelCost` + `sessionsWithUnknownModelCost`, MCP marks such sessions `[fallback pricing]` |
| F.2 | Explain cache-write over-count vs reported (Opus/Sonnet +17–21%) | done | 1.1 — our bug in coverage windows. All over-count was in 00ace3a8 segment A (startTime 2026-10-09, flushes through 11-03, Claude Code 2.1.295→2.1.316): a resumed process restores the last flushed cost-state and keeps its startTime, so one startTime spanned 8 processes. Process 2.1.299 (10-14→10-21) exited without writing cost-state; 2.1.306 restored the 10-13 snapshot, so ~$68 Opus + ~$41 Sonnet of its turns were never in the report but sat inside our [startTime, last flush] window. Ruled out with numbers: TTL split (segments B/C match 5m/1h per model within 1%), double counting (0 message ids across files, per-file = global dedupe), long-context tier (Claude Code's costUSD reproduces at flat rates), subagent exclusion (subagent cache writes included in reported in B/C). Fix: per-process windows (version change = new process; later flush covers from max(previous flush, process start)); schema 19. Cache-write tokens Opus +15.4%→-1.0%, Sonnet +19.3%→-4.6%; cost drift overall +7.46%→-3.79% |
| F.3 | Sanitise memory/MEMORY.md HTML (stored XSS via `marked` + `dangerouslySetInnerHTML`); same for info/plans pages | done | Phase 1 review — fixed: `next-app/lib/markdown.ts` renderMarkdown = marked + isomorphic-dompurify, server-side, used by memory route, info and plans pages |
| F.4 | Latency shares: keep subagent time and overlapping/parallel tool time out of main-thread wall-time shares; skip sessions without turn_duration | done | Phase 1 review — fixed: latency split main/subagent, tool exec wall-clock union of overlapping intervals, shares only over sessions with turn_duration; schema 7. Real data: main shares thinking 2.6%, streaming 2.5%, tool exec 12.2% (was 59%); subagent tool time 65h wall shown separately |
| F.5 | Reconciliation: per-segment coverage windows so crash gaps count as unreported tail, not drift (schema bump) | done | Phase 1 review — fixed: `ReportedCost.windows` per segment [startTime, coveredThrough], turn reported if inside any window; schema 8. Real data unchanged (+8.71%): no turns in crash gaps. Remaining drift concentrated in 00ace3a8 segment A (+18.9%), Fable +59% there → see F.1 |
| F.6 | Move session-page reconciliation math into the analyzer (`reconcileSession`) so all views agree | done | Phase 1 review — fixed: `reconcileSession` exported from analyzer, returned by session API, SessionPage renders it |
| F.7 | Instruction loads: per-session actual tokens double-count CLAUDE.md reloaded on compaction/resume — take max per path, report re-injections separately | done | Phase 2 review (bug) — fixed |
| F.8 | `/api/*` reachable cross-site (no Origin / Sec-Fetch-Site check); `/api/history?regex=1` ReDoS can hang the app — add middleware + regex guard | done | Phase 2 review (risk) — fixed |
| F.9 | Background: fire cap keeps oldest 500 (freezes `lastFire`), job cost `fire + session` would double-count — keep newest + exact count, pick one cost | done | Phase 2 review (risk) — fixed |
| F.10 | history.jsonl and jobs timelines re-read in full per request — cache by mtime+size | done | Phase 2 review (perf) — fixed |
| F.11 | Extract shared `promptCostsBySession` / `filterSessions` (4× / 3× copies), reuse `foldArtifact`; flag artifact prompt-cap truncation; cache.ts schema notes v10–v13 | done | Phase 2 review (cleanup) — fixed |
| F.12 | DNS-rebinding Host check covered only `/api`; `/plans` pages read private files server-side | done | Phase 3 review (bug) — fixed: middleware matcher covers all routes, cross-site checks stay API-only |
| F.13 | Churn keyed by path relative to a changing cwd → same file split under two keys; key by absolute path, relativise on output | done | Phase 3 review (risk) — fixed |
| F.14 | Permission timeline built from subagent user lines too → main turns charged to subagent mode; main thread only | done | Phase 3 review (risk) — fixed |
| F.15 | Compaction window stays open past the next user prompt (counts @-mentions as re-attached); subagent compactions costed with main turns | done | Phase 3 review (risk) — fixed |
| F.16 | Live sessions: validate pid > 0, treat alive-but-stale entries as ended (pid reuse); encode sessionId in links; document stats-cache vs JSONL day timezone | done | Phase 3 review (risk/nit) — fixed |
| F.17 | Phase 4 review: `days` filter kept whole sessions (7d heatmap $1,073.78 vs real $97.61) — added `clipSessions` (turns/timeline clipped to window) used by efficiency + skills APIs, Overview/Sessions sum in-window usage via per-day session data; exact `projectKey` filter for the UI; refresh/stale-data/cache fixes, history origin from linked prompt, drift threshold from API, UTC month projection, migrated LongTermHistory/ConfigBanner off legacy CSS, Agents subagent preview cards | done | Phase 4 review — fixed (7d heatmap now $98.69 = dailyStats 7d) |
| F.18 | Phase 5 review: `edited_text_file` mostly Claude's own Bash writes (sed/prettier/git checkout) — classify `shell` vs `outside` per thread (schema 22); context-injection 600 cap dropped 73% — stored as per-source aggregates with timestamps, no cap, `deferred_tools_record` dropped, skill listing priced per thread; `clipSessions` now clips every timestamped meta list; context-tax/churn MCP tools use `clipSessions`; recommendations: 1h-write-aware subagent repricing, window = min(days, max(7, span)), cache-miss no longer double-counts thinking drops / post-compaction rebuilds, "up to" not summed, `summary` field, Overview max 2 recs after bad findings, Spend tabs Overview first | done | Phase 5 review — see Log F.18 |
| F.19 | Dependency upgrade: Next 16, TypeScript 7, better-sqlite3 13, @types/node 26, React 19.3 | done | Maintenance — see Log F.19 |

---

## Notes
- Session-quality facets (`~/.claude/usage-data/facets/`) exist only after `/insights`
  has been run; the Quality page is empty without them.

### Log — 2.1 Session timeline & recaps
- 2026-12-13: Shipped. `SessionMeta.timeline` (recap, title, custom_title, agent_name, compaction, prompt, segment), schema 9. "Session story" card on session page; Timeline section in `get_session_detail` (no prompt text). `last-prompt` carries no text/time — unused. Title records have no timestamp → take preceding record's. Caps raised to 2000 prompts / 1000 other per file after 300/200 clipped the largest session (714 prompts, 296 recaps).

### Log — 2.2 Skill & plugin ROI
- 2026-12-13: Shipped. `SessionMeta.skills` (invocations from `Skill` tool_use + `invoked_skills` attachments, listing size), schema 10. `buildSkillAnalytics`, MCP `get_skill_analytics`, card on /efficiency. `invoked_skills` is a cumulative snapshot re-sent after compaction/resume — counted once per (session, skill) and only without a matching tool call. Skill cost = prompts that invoked it (overlaps across skills). Real data: 36 invocations, superpowers 32; listing ≈8.5K tokens/session (88 skills), 93 listed skills never invoked. Listing-overhead $ estimate is rough/high (counts subagent turns, which carry their own listings) — refine if it matters.

### Log — 2.3 Real CLAUDE.md load tracking
- 2026-12-13: Shipped. `SessionMeta.instructionLoads` from `instructions` (files[] with type Project/AutoMem, reason compaction/session_start) and `nested_memory` attachments, schema 11. `buildInstructionLoadAnalytics`; actual-loads table on project page and Context Limit page; section in `get_context_limit_stats`. Real data: disk estimate overshoots (sums every CLAUDE.md within depth 4) — claude-code-analyzer −33%, earth-maps-portal −92%; maths-guru close (−7%). Caveat: per-session actual counts main-thread loads only.

### Log — 2.4 Artifact tracking
- 2026-12-13: Shipped. `SessionMeta.artifacts` from successful `mcp__claude-artifacts__*` results (slug/url/version from result JSON), `Artifact` opens, `frame-link` with `frameUrl`, titles from `artifact-comment-monitor`; schema 12. `artifact-autoreact-ledger` ignored (watched, not produced). `buildArtifactAnalytics`, MCP `get_artifact_analytics`, card on /efficiency + per-session table. Real data: 5 artifacts, 31 versions, 13 prompts ≈$19.6. Caveat: prompt cost includes read-only touches; Claude Docs tools not tracked.

### Log — 2.5 Prompt history search
- 2026-12-13: Shipped. `readPromptHistory` / `searchPrompts` over `~/.claude/history.jsonl` (979 lines: display, pastedContents, timestamp ms, project cwd, sessionId) — in-memory, no FTS needed. `/history` page, `/api/history`, MCP `search_prompt_history`. Every line has a sessionId (100% linked); prompt cost joins nearest timeline prompt event within 2 min — 58% coverage (typed time vs logged time drift). Could raise coverage by matching text instead of time.

### Log — 2.6 Background tasks & scheduling
- 2026-12-13: Shipped. `SessionMeta.backgroundTasks` (task_status: local_bash→shell, local_agent→agent), `scheduledFires` (scheduled_task_fire), `cronTasks` (session_cron_carry — only source of cron definitions); schema 13. `~/.claude/jobs/<id>` is daemon session state, not cron. `buildBackgroundAnalytics`, MCP `get_background_tasks`, efficiency card + session rows. Real data: 26 tasks (18 agent, 8 shell), 38 fires; task_notification prompts $113, scheduled prompts $74. Gaps: shell tasks never log a terminal status (no success/duration); fires carry no promptId so per-job cost ≈0 — could join fire → next scheduled-origin prompt by time.

### Log — 3.1 Compaction quality
- 2026-12-13: Shipped. `CompactEvent` gains `idle`, `reattachedFiles/Chars/Tokens/Refs` (window = boundary → first assistant line; `file` attachments carry size, `compact_file_reference` path only; idle from "Compacted while idle" `system/informational` notice); schema 15. `buildCompactionQuality` (idle vs mid-work, next-3-turn and rebuild cost). Real data: 58 compactions, 43 idle; mid-work costlier to recover ($0.91 vs $0.59 next 3 turns).

### Log — 3.4 Live sessions from session registry
- 2026-12-13: Shipped. `readLiveSessions` over `~/.claude/sessions/<pid>.json` (status busy/idle, pid liveness via signal 0; `.key` files ignored). `get_active_sessions` and /api/active-sessions prefer registry, fall back to mtime. 3 entries, all alive and matched.

### Log — 3.5 Long-term history from stats cache
- 2026-12-13: Shipped. `readStatsCache` + `buildLongTermHistory` (union by day, source stats-cache/jsonl/both), MCP `get_long_term_history`, dashboard card. Stats cache adds 34 pre-JSONL days (2026-06-04..08-13); tokens only (input+output), no cost.

### Log — 3.6 Permission-mode timeline
- 2026-12-13: Shipped. `permissionTimeline` from `permission-mode` records (no timestamp → last seen) + `auto_mode` attachments; `command_permissions` counted only (no mode). `buildPermissionModeStats`, efficiency card, session row, MCP sections. Real data is 100% `auto` — transitions only exercised by unit tests.

### Log — 3.2 Code churn / edit thrash
- 2026-12-13: Shipped. `SessionMeta.fileChurn` from successful Edit/Write/MultiEdit/NotebookEdit results + `file-history-snapshot` versions (backup names hash the path, not content → reverts detected from inverse edit hashes instead); schema 16. MCP `get_code_churn`, efficiency card, session table. Real data: 331 edits over 264 files, 1 thrash file, 0 exact reverts.

### Log — 3.3 API request shape & routing
- 2026-12-13: Shipped. `SessionMeta.apiRequests` aggregates `api-request` params (model, effort, thinking, betas, max_tokens, context edits) + `api-request-shape` (tools, tool/system chars); `api-request-route` is only provider/credential. No id join to turns — mismatch check pairs each request with the next response. MCP `get_api_request_stats`, efficiency card. Real data: 16.9K requests, ~23 tools and ~55K chars of tool definitions per request, 0 model mismatches.

### Log — F.18 Phase 5 review
- 2026-12-13: Done (schema 22). Real data before -> after (5 sessions, all time unless noted): (1) your-edits touch-up 34.8% of Claude-edited files (95/273, 169 edits, median 1.4 min) -> 0.7% (2/273; 3 outside edits, 166 changes in 153 files attributed to Claude's shell/git commands). (2) context tax $82.13 (7.2% of $1145 spend, 600-injection cap dropped ~73%) -> $513.87 (44.7% of $1149; 6.2K injections: skill listing $201 (634, now per thread incl. subagents), tool listings $114, agent listing $92, hooks $57, MCP $41, CLAUDE.md/memory $9); the jump is mostly previously dropped subagent-file injections plus per-thread skill listings. (3) 7-day idle-compaction recommendation $105.50/mo (whole-session rebuild cost of old compactions) -> $6.71/mo after `clipSessions` clips compactEvents; 7d recommendation set now window-correct. Recommendations 30d: long-sessions $31.81, subagent-model $21.71, skills-unused $8.75, mcp-unused $8.64 (now includes full injection data), idle-compactions $4.81. Demo emits both Claude-shell (prettier) and genuine outside edits.

- 2026-12-13: Sanity check of the context-tax jump ($513.87, 44.7%) on real data: the per-thread invariants failed because reads were charged past compactions (2 main threads over actual cache reads by 1.0B tokens; 4167 of 20.9K checked turns had more injected tokens assumed in the prefix than their total input; the 52-compaction session re-sends listings after each compaction and each copy was read for the rest of the session). Fix: injection reads end at the next compaction of the same thread. After: tax $66.75 = 5.8% of $1150 spend (skills $32.11, agents $10.78, instructions $8.55, tools $7.99, MCP $5.27, hooks $2.05); per-thread read excess 1 thread / 1.2K tokens, write excess 1 thread / 10K tokens (negligible), 0 turn violations. chars/3.5 check: injected tokens before a subagent's first turn are 28-58% of that turn's total input (p50 33%, never above 100%). Subagent skill/agent listings appear once per thread (a full listing, not repeated deltas). Not fixed: resumes that re-send a block that still sits in the prefix are priced as new writes (cannot be told apart from the logs).

### Log — F.19 Dependency upgrade
- 2026-12-13: Minor/patch: react/react-dom 19.3.1, @types/react 19.3.3, @types/react-dom 19.3.0, marked 18.4.1, tsx 4.23.16 (needed `npm dedupe`: a stale React 19.2.8 next to 19.3.1 broke prerendering with "reading 'useContext'"). Majors, all kept: better-sqlite3 13.2.0 + @types/better-sqlite3 9.6.0 (no code changes; must be hoisted to root `node_modules` or Next bundles its new dynamic `binding.js` and the API 500s), @types/node 26.6.12, next 16.5.1 (`middleware.ts` -> `proxy.ts` / `export function proxy`; tsconfig `jsx: react-jsx` is mandatory and `.next/dev/types` is added; params were already async, no `next lint` use; Turbopack is now the default and warns 14x "Dynamic filesystem access causes tracing of the whole project" for analyzer fs reads, which only matters for standalone deploys), typescript 7.0.2 (`types: ["node"]` in `tsconfig.base.json` since TS 6+ no longer loads all `@types`; `next build` type-checks with it and fails on errors; vitest/tsx use esbuild). `npm run demo` now rebuilds when the Next version that built `.next-demo` changes (a Next 15 bundle does not start on 16). `npm audit fix` (cross-spawn): 0 vulnerabilities. Not upgraded: vitest/@vitest/coverage-v8 5 (out of scope). Verified: 276 analyzer + 74 MCP + 6 next-app tests, tsc clean, MCP 26 tools (dist and tsx), prod + Turbopack dev on demo data: all pages render real content in headless Chrome (same text as before the upgrade), APIs return data, `/efficiency` 307 -> `/spend`, proxy still 403s cross-origin API calls and foreign Host headers.

### Log — 5.1 Context tax
- 2026-12-13: Shipped. `SessionMeta.contextInjections` (schema 20) from hook_additional_context, deferred_tools_delta/record, mcp_instructions_delta, agent_listing_delta (sizes only); `buildContextTax` (cache-write once + cache-read per later turn of the thread, same as skill listing; see GLOSSARY), `/api/context-tax`, MCP `get_context_tax`, /context "Context tax" tab, Overview finding above 10% of spend. Demo emits the new attachments. Real data (5 long sessions, 1402 prompts): tax $82 = 7.2% of $1143 spend, ~887 tokens and $0.059 per prompt; by kind skill listing 23%, agent listing 22.5% (165 injections, mostly subagent files), tool listings 20%, hooks 15%, CLAUDE.md/memory 10%, MCP instructions 9%.

### Log — 5.2 Your edits vs Claude's
- 2026-12-13: Shipped. `SessionMeta.humanEdits` from `edited_text_file` (filename, line timestamp; snippet dropped; rereadEntry.timestamp is the detection time, not an mtime) plus `FileChurnEntry.editTs`, schema 21. `buildHumanEdits` joins with churn; `/api/human-edits`, "Your edits" KPIs + table on /quality Code churn tab, section in `get_code_churn`. Real data: 169 outside edits on 155 files in 5 sessions; user touched up 95 of 273 Claude-edited files (34.8%), median 1.4 min after Claude's last edit, p90 89.6 min.

### Log — 5.5 Artifact search
- 2026-12-13: Shipped. `searchArtifacts` (analyzer `artifact-search.ts`, text extraction in `artifact-text.ts`); rows are replaced per source file on re-parse (delete trigger keeps FTS in step); plain queries use FTS5 bm25 with prefix tokens (all required), title matches boosted, regex scans rows under a 1.5 s budget with the /api/history guards. Real data: 6 artifacts in scope, none with publish_version/edit_version content (the logs only hold publish_files: 36 calls, file names `as`/`path`, no file bodies; create_from_type 5 calls, title only), so 0 artifacts have page text; indexed 32 file-name rows and 4 title rows over 4 artifacts. Demo now emits publish_version HTML and edit_version edits.
- 2026-12-13: Follow-up: publish_files files that still exist on disk are indexed at parse time (`artifact-disk.ts`, schema 24: `artifact_text.source/file/file_mtime`). Only paths from publish_files tool_use inputs; lstat regular files only (symlinks skipped), text-extension allowlist, <= 512 KB, 8 MB per parsed file and 50 MB per scan budgets; async reads inside the already-async parse, so the scan singleton never blocks requests. Cached JSONL files are not re-parsed so there is no repeat cost. Disk rows survive a re-parse when the file is gone. Cold full scan on real data (5 sessions), 2 runs each: 5.32 s without disk indexing vs 5.29 s with (no measurable difference); artifacts with content 0 -> 1 of 6 (most published files were temp files that no longer exist). Demo writes real files under `.demo/artifact-files`.

### Log — 5.3 Recommendations with $ impact
- 2026-12-13: Shipped. `buildRecommendations` (analyzer `recommendations.ts`) composes `buildContextTax`, `buildSkillAnalytics`, `buildCompactionQuality`, `buildEfficiencyInsights` plus subagent infos; rules: routine (general-purpose/Explore) Opus subagents repriced at Sonnet, unused skills, never-called MCP servers, heavy hooks (50% trim), CLAUDE.md (30% trim), idle compactions, top cache-miss reason, thinking-drop kind, turns past 200K context (bucket edge, not 150K). Monthly = window x 30/days (min 7-day window). `/api/recommendations`, MCP `get_recommendations` (25 tools), `/spend` new first tab `recommendations`, Overview shows top 3 with a "Save ~$X/mo" badge.

### Log — 4.1 UX audit / 4.2 Mockups
- 2026-12-13: 4.1 done — `docs/UX_AUDIT.md` (page inventory, nav, hierarchy, visual system, pain points, proposed IA). 4.2: canvas "Usage analyzer UI redesign directions" (private artifact https://claude.ai/artifact/P3TwFgTJ55NbMbAmLj6dXk) with three Overview directions on the same IA and real aggregates (project names anonymised): A Ledger (light, grouped labelled sidebar, KPI cards, stacked daily spend, "needs attention"), B Console (dark, dense top-tab dev tool, mono numbers, hour heatmap, live sessions + alerts), C Story (findings-first, serif headline sentence, finding cards with actions). Waiting on a pick before mocking Session/Efficiency pages and 4.3.
- 2026-12-13: User picked A Ledger, with dark mode and B's hour × weekday heatmap in place of bar charts. Canvas now has A across all pages: Overview (light + dark), About & help, Spend, Agents & Automation, Time & Activity (the /efficiency split, card mapping in `docs/EFFICIENCY_MAP.md`), Context & Memory (Limits, Compaction tabs), Quality & Output, Prompt history, Plans. Shared tokens are CSS custom properties with a `.dark` override (seed for 4.3). Session/Project page mocks still to do.

### Log — 4.5 First-run splash
- 2026-12-13: 4.5 done. `packages/analyzer/src/progress.ts` (globalThis state: phase idle/discovering/parsing/aggregating/done, total/done/parsed, currentProject, startedAt/finishedAt) updated by `analyze()`; `getScanProgress()` exported; cached files count as done. `next-app/lib/server/cache.ts` keeps one in-flight scan (globalThis), shared by data APIs, `/api/scan-status` and `/api/refresh` (refresh no longer drops the loaded result, so data stays available during a re-scan). `/api/scan-status` returns progress + `ready` (loaded and not scanning) and kicks off the first scan without awaiting it. `ScanSplash` (in AppShell, 500 ms poll, 350 ms grace so warm starts do not flash, fades out then `notifyRefreshed`) and `ScanSpinner` (RefreshControl while busy); respects reduced motion. `CLAUDE_ANALYZER_SCAN_DELAY_MS` slows each file for demos/screenshots. Verified with `npm run demo -- --rebuild` (cold cache): scan-status moved 0/41 -> 16 -> 32 -> ready.

### Log — 4.3 Design system / 4.4 UI refresh
- 2026-12-13: 4.3 done. Ledger tokens in `globals.css` (light default, `[data-theme="dark"]`; type, spacing, radius, heat ramp `--h0..4`, model palette `--m1..5`; legacy `--bg2/--green/...` aliased so old pages follow both themes), Inter via `next/font`. Components in `next-app/components/ui/` with CSS modules: AppShell, PageHeader (+RangeControl, ProjectSelect), RefreshControl, Tabs (`?tab=`), Card/Grid/Stack, KpiCard/KpiRow, ShareBar, Heatmap, TrendSpark, DataTable, Badge, EmptyState, Skeleton, Segmented, ThemeToggle. Hooks: `useFilters` (URL `days`/`project`), `useApi`/`useRefreshKey`, `useProjects`, `useAllSessions`. Contract in `docs/DESIGN_SYSTEM.md`.
- 2026-12-13: 4.4 started. AppShell replaces the icon nav on every route. New routes `/spend`, `/agents`, `/time` (render EfficiencyReport until the split), `/context` (Compaction / Limits tabs), `/sessions` (list from per-project APIs); `/compaction` and `/context-limit` redirect (next.config). Analyzer: `EfficiencyInsights.hourWeekday[weekday 0=Sun][hour]` = `{cost, turns, prompts}` (UTC, prompts counted at their first turn); `/api/efficiency` and `/api/skills` accept `days`/`project`. Overview rebuilt: KPIs (spend + reconciliation drift, subagent share, cache reads, limit hits/compactions), hour × weekday heatmap with by-model share and 30-day trend, Live now, Needs attention (drift, limit hits, mid-work compactions, never-used skills, thrash files, cache-miss waste), recent sessions, long-term history. By-model and trend stay all-projects (summary API is unscoped). Old `Dashboard.tsx` (model cost simulator, projects table) is no longer routed; its simulator belongs on Spend. Remaining: migrate Spend, Agents, Time, Context, Quality, History, Plans, Insights, Info, Session and Project pages.
- 2026-12-13: 4.4 done. `/context` (Context size, Compaction, Limits, Instructions & memory) and `/quality` (Outcomes, ROI, Reliability, Code churn, API requests) migrated; both fetch `/api/efficiency` once via `useEfficiency`. New ui components `Prose`, `SearchInput`, `Callout`. Removed old `QualityReport`, `CompactionReport`, `ContextLimitReport`, `ActiveSessions`, `AppLogo`, `Breadcrumb`, `InfoModal`, `NavRefreshPopover`, `Sparkline` and ~210 unused `globals.css` classes (file now tokens, base, and the legacy rules `LongTermHistory`/`ConfigBanner` still use). Known gaps: range/project filters are not honoured by all-time APIs (compaction, context-limit, instruction-loads, quality, reconciliation, summary), so those tabs say "all time"; no per-prompt top list on Spend (efficiency API returns only prompt statistics); history prompt origin is inferred; Plans extras from the mockup are not built; Limits omits the illustrative context-growth chart; Instructions & memory shows memory for one chosen project at a time (no cross-project memory API in the UI).
