# UX Audit (roadmap 4.1)

Scope: Next.js app in `next-app/` as of commit e60da77. Input for the Phase 4 redesign mockups. Code reviewed by skimming `app/**/page.tsx`, `components/*`, `app/globals.css`. Numbers come from the live local data (aggregates only).

## 1. Page inventory

All pages share one 1100px centered `.page` column (no sidebar) under a 52px sticky top bar.

| Route | Component | Purpose | Cards / sections, in order | Length |
|---|---|---|---|---|
| `/` | `Dashboard` | Global overview | ActiveSessions; plan notice; stat grid (cost, projects, sessions, tokens, cache eff., limit hits); LongTermHistory; Daily Cost 30d (Sparkline) + By Model; Projects table | ~6 cards, short |
| `/project/[key]` | `ProjectPage` | One project | stat grid; Token Breakdown (TokenBar); CLAUDE.md files + Instruction loads (InstructionLoadsTable); MemoryExplorer; paginated sessions table | ~5 cards |
| `/session/[id]` | `SessionPage` | One session | stat grid (project, date, turns, subagents, cost, reported cost, limit); Token Breakdown; Session Info (facets, quality, activity, compaction, tools: one very tall card); Most-edited files; Artifacts; SessionTimeline ("Session story"); "Timeline" (raw message/turn table with filter/search); Subagents (collapsible, per-agent TokenBar) | ~8 cards, **very long** |
| `/efficiency` | `EfficiencyReport` | All turn-derived analytics | CostReconciliation; SubagentAnalytics; SkillAnalytics; ArtifactAnalytics; BackgroundTasks; then 22 inline cards: Context Size, Cost per Prompt, Spend by Origin, Spend by Effort, Cache-Miss Waste, Thinking Drops, Where Time Goes, Subagent vs Main Cost, Ephemeral TTL, Weekday, Hour, Turn Duration, Thinking, Tool Reliability, Permission Denials & API Errors, Most-churned Files, API Requests, Spend by Permission Mode, Permissions & Bash Health, Hook Overhead | **~27 cards, one scroll; worst page** |
| `/quality` | `QualityReport` | Facet/session-meta quality | ROI; Tool Reliability (duplicate of /efficiency); methodology notes; Feature Adoption; Cost by Outcome; What Went Wrong; Goal Categories; Spend by Goal; Spend by Language; Most-Used Tools; Language Mix; Projects by Quality; Recent Scored Sessions | ~13 cards |
| `/compaction` | `CompactionReport` | Compaction friction | Compacted vs Clean cost; Compaction Quality (+ costliest windows); Triggers; Projects by Frequency | ~4 |
| `/context-limit` | `ContextLimitReport` | Limit hits and CLAUDE.md cost | "What causes limit hits?"; Projects by Limit Hits; Sessions That Hit Limit; Actual Loads vs Disk Estimate | ~4 |
| `/history` | inline page | Prompt-history search (text/regex, project, days) | search form; results list linking to session | 1 |
| `/insights` | `InsightsClient` | Embeds Claude's `/insights` report.html | iframe/launcher, 900px column | 1 |
| `/plans`, `/plans/[filename]` | inline | List and render `~/.claude/plans` markdown | list; rendered markdown | 1 |
| `/info` | inline | Renders README | one card, 760px column | 1 |

Cross-cutting: `ConfigBanner` (plan setup) above every page; `NavRefreshPopover` (plan, auto-refresh, refresh) is portaled into `#nav-actions` by the Dashboard only; `InfoModal`/`Breadcrumb` for orientation.

## 2. Navigation

- Top bar: logo (to `/`), then 8 unlabeled icon-only buttons (Insights, Quality, Efficiency, History, Plans, Context Limit, Compaction, Info) plus theme toggle. Labels exist only as tooltips (`title`), so nothing tells a new user what "lightning bolt" or "folded arrows" means. No active-state highlight was found in `ClientLayout`.
- Hierarchy navigation is Dashboard row to `/project/[key]` to `/session/[id]` via `.link` cells and a `Breadcrumb`. `/history` hits link to sessions.
- Dead ends: `/efficiency` rows (top context sessions, thinking-drop sessions, churned files, artifacts) mostly show data with weak or no links to the session. Reports (`/compaction`, `/context-limit`) link to sessions, but nothing links back from a session to the matching report.
- Only reachable by URL or indirectly: `/plans/[filename]` (via list only). Per-feature analytics (skills, artifacts, background tasks, subagents, reconciliation, long-term history, memory) have no nav entry of their own; they are buried in `/efficiency`, `/` or `/project/*`.
- No global project or time-range filter: `days`/project exist in MCP and APIs but the UI filters per page (if at all).
- Nav is already at its icon limit; adding any new page means a ninth mystery icon.

## 3. Information hierarchy issues

1. **No headline on the detail-heavy pages.** `/efficiency` opens with CostReconciliation (an audit table) instead of "what did I spend, what is wasteful". Real data: total $1117, but only $3.78 cache-miss waste and 7.5% reconciliation drift: tiny relative to the headline, yet shown first in equal weight.
2. **Dashboard shows total cost, but not the findings.** Biggest signals are hidden: Opus is 61% of cost ($685 of $1117), subagents are 37% of cost, one project is 87% of spend, 16 limit hits, 58 compactions. None is surfaced as an insight or alert.
3. **Duplicated metrics:** Tool Reliability on `/efficiency` and `/quality`; limit-hit counts on `/`, project, session, `/context-limit`, `/compaction`; compaction counts on `/compaction`, session, project; subagent cost on `/efficiency` (twice: SubagentAnalytics and "Subagent vs Main"), and per-session; By Model on `/` plus model switching and API Requests by model on `/efficiency`; Spend by Origin/Effort/Permission Mode as three separate cards of the same shape.
4. **Naming collision:** session page has "Session story" (SessionTimeline) and "Timeline" (raw turn table).
5. **Cards that belong together** (current flat order is by build date, not by question):
   - Cost: CostReconciliation, Cost per Prompt, Spend by Origin/Effort/Permission Mode, SkillAnalytics, ArtifactAnalytics, ROI (`/quality`), By Model, Subagent cost.
   - Time: Where Time Goes (latency), Turn Duration, cadence (inside efficiency), weekday/hour usage, queue.
   - Context: Context Size, Cache-Miss Waste, Thinking Drops, Ephemeral TTL, Compaction (page), Context Limit (page), CLAUDE.md loads (project page + context-limit), MemoryExplorer (project page).
   - Agents and automation: SubagentAnalytics, Subagent vs Main, BackgroundTasks, hooks, scheduled fires, Skills.
   - Quality: `/quality` plus Tool Reliability, Permission Denials, Bash Health, API errors.
   - Code output: Most-churned Files, ROI, Most-edited files (session).
6. **Session page is a data dump:** Session Info is a single card mixing facets, outcome, activity, compaction and tools; the raw turn table sits mid-page between story and subagents.
7. **Methodology text inline** (`.method-h`/`.method-note` blocks on `/quality`) pushes numbers down; belongs behind an info popover (InfoModal exists, 24 uses).

## 4. Visual system as-is (`app/globals.css`, 1858 lines)

- **Colors:** 9 semantic CSS vars (`--bg/bg2/bg3`, `--border`, `--text/text2`, `--accent` #D97757, `--green/purple/orange/red`) with a complete `[data-theme="dark"]` override and a theme toggle (localStorage `claude-theme`). Note `--accent` and `--orange` are the same hex in light mode. No blue, no yellow/warning semantic, no sequential/categorical chart palette. 32 hard-coded hex values in CSS and 13 in components (charts, badges) bypass the variables (dark mode risk).
- **Typography:** system sans 14px base, mono for numbers/ids. No type-scale tokens; font sizes are one-offs: 12px (25 uses), 13px (22), 11px (19), 14px (10), 10px, 9px, plus 0.86rem, 16/18/22/24/28px. Many 11px and 9-10px labels hurt legibility. `.card h2` is the only heading style; `h3` styled ad hoc (`.method-h`).
- **Spacing/layout:** `--radius: 8px`, two shadows; no spacing tokens (px literals everywhere). One `max-width: 1100px` column; sub-pages override with inline 760/860/900px. Only two media queries (700px, 720px): minimal responsive design.
- **Patterns:** `.card` (+ `.card-header-row`/`.section-header`, two similar header classes), `.stat-grid` + `.stat-card` (`.stat-label`, `.stat-value`, `.small`, `.stat-sub`, `.stat-card-limit`, `.stat-value-muted`), `.table` / `.table-sm`, `.badge` + 3 one-off variants (`-branch`, `-compact`, `-limit`), `.link`, `.section-desc`, `.btn-theme` reused as the icon-nav-link class. 234 distinct top-level classes in one global file.
- **Charts:** hand-rolled, no chart lib. `Sparkline` (SVG, 117 lines) for daily cost; `TokenBar` (stacked div bar); the rest is CSS div bars in tables (weekday/hour/buckets). No axes, tooltips or legends beyond `title` attributes; no shared categorical palette.
- **Inline styles (`style={{`) counts:** MemoryExplorer 14, QualityReport 14, Sparkline 6, history page 6, ProjectPage 5, SessionPage 5, InsightsClient 5, EfficiencyReport 3, LongTermHistory 3, TokenBar 3, CompactionReport 2, plans 2, and 1 each in ActiveSessions, ContextLimitReport, Dashboard, InstructionLoadsTable, NavRefreshPopover, info, insights, plans/[filename]. About 76 total, concentrated in the newest components, which suggests ad-hoc layout where no utility exists (flex rows, max-width wrappers).
- **State patterns:** every report fetches its own API on mount; loading/empty/error treatments vary per component (no shared `Skeleton`/`EmptyState`).

## 5. Pain points and quick wins, ranked

1. **`/efficiency` is a 27-card flat scroll** (832-line component). Quick win: split into 4-5 tabbed/sectioned pages (Spend, Time, Context, Agents, Reliability), with a sticky in-page TOC; no data changes needed.
2. **Icon-only nav with 8 unlabeled icons.** Quick win: labeled grouped nav (sidebar or top tabs) plus active state; move Info/Plans to a footer/secondary group.
3. **No headline insights on the dashboard.** Quick win: "Top findings" strip computed from existing APIs (top model share, subagent share, worst project, limit hits, reconciliation drift) linking to the relevant section.
4. **Session page overload.** Quick win: tabs (Overview, Story, Turns, Subagents, Files/Artifacts) and split Session Info into 3 small cards; rename the raw "Timeline" to "Turns".
5. **Duplicated metrics and cards.** Quick win: single home for Tool Reliability; merge Spend by Origin/Effort/Permission Mode into one "Spend by..." card with a dimension switcher; merge the two subagent-cost cards.
6. **No shared filters.** Quick win: global time-range + project selector in the header applied to all reports (APIs already accept days/project in the MCP layer; verify route support).
7. **Visual debt.** Tokenize type scale (xs 11 / sm 12 / base 13-14 / lg / xl), spacing, add `--blue`/`--yellow`, a categorical chart palette, replace hard-coded hex, replace inline styles with a few utility classes (`.row`, `.stack`, `.page-narrow`).
8. **Weak cross-links.** Efficiency rows to session; session to its compaction/limit/churn context; report cards to the session list.
9. **Responsive/readability:** only 2 breakpoints; 9-11px text; wide tables overflow.
10. **Inline methodology text** into popovers; shared Loading/Empty/Error components.

## 6. Proposed information architecture

Left sidebar (collapsible, labeled, grouped) plus a global header with time-range, project filter, refresh and theme. Top-level sections:

- **Overview** (`/`): headline stats, Top findings, active sessions, 30-day trend, long-term history, project leaderboard.
- **Spend**: Trend and projection; By model (and cross-model simulator); By project; Prompts (cost per prompt, origin, effort, permission mode); Cache economics (cache-miss waste, thinking drops, TTL split); Reconciliation (computed vs reported); Skills and artifacts ROI.
- **Sessions**: session list (new global list with filters, sortable by cost/duration/outcome); session detail with tabs (Overview, Story, Turns, Subagents, Files and Artifacts); project pages live under Projects.
- **Context and Memory**: Context size and growth; Compaction (+ quality); Context-limit hits; CLAUDE.md and instruction loads; Auto-memory explorer.
- **Agents and Automation**: Subagents (type, model mismatch, cost share); Background tasks and scheduled fires; Hooks; Skills/plugins usage; Permission modes and decisions.
- **Time and Activity**: Where time goes (latency), turn duration and cadence, weekday/hour usage, queue and interruptions.
- **Quality and Output**: success/friction, outcomes, goals, ROI ($/commit, lines/$), tool reliability, API errors, code churn/thrash.
- **Search**: Prompt history, Plans, Insights (Claude report).
- Footer: Info/README, settings (plan, refresh).

Routes can stay (`/efficiency` splits to `/spend`, `/context`, `/agents`, `/time`) with redirects, keeping the API layer unchanged.

## 7. Real-data notes for mockups (aggregates only)

- Scale: 4 projects, 5 sessions, 20,298 turns, 1,372 prompts, 551 subagents, 26 background tasks, 7 skills (36 invocations), 5 artifacts (31 versions), 58 compactions (55 auto, 3 manual), 16 limit hits across 4 of 5 sessions.
- Total cost **$1,117.26**. By model: opus-5-5 $685.4 (61%), sonnet-5-5 $325.8 (29%), fable-5-2 $105.9 (9%), haiku-5-5 $0.1. By project: $974.6, $58.3, $44.2, $40.2 (heavily skewed; mockups need to handle one dominant bar).
- Tokens: 2.71B cache-read, 94M cache-write, 14.3M output, 41k fresh input: cache-read is ~96% of volume; format as B/M.
- Reconciliation: computed $1,115.5 vs reported $1,038.0, delta $77.5 (7.5%, above the 5% drift threshold), unreported tail $1.75.
- Efficiency: subagent share 37.1% ($414.7 vs $702.6 main); cache-miss waste $3.78; thinking share of output 26.2%; ephemeral writes 63.6% 5-minute; context median 114k / p90 243k tokens; prompt cost median $0.50, max $12.81; turn duration median 32s; turn cadence median 9.3s, p90 141s; 1,467 hook invocations; 15 churn rows, 1 thrash file.
- Quality: 3 scored sessions, success rate 100%, friction 66.7%, avg duration 395 min, 23 commits, 10 pushes, +261/-6 lines, 5 files modified, 0 interruptions, 6 tool errors. (Small samples: mockups should show "n=3" style hints.)
- Subagents: 538 of 551 are `general-purpose` ($405.8, avg $0.75); a few `fork` and `feature-dev:*` reviewers.
- Long-term history spans 2026-06-04 to 2026-12-13 (stats-cache until 2026-08-13, JSONL after).
- Mockup sizing: expect 40+ tool names, 7 skills, a 24-bar hour chart, 7-bar weekday chart, 3 effort levels, 7 origins.
