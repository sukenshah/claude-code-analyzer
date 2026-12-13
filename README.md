<!-- HERO_GIF -->

# Claude Code Analyzer

**See where your Claude Code tokens and dollars actually go: per session, per prompt, per project. 100% local.**

A local Claude Code usage analyzer: token usage and cost from your Claude Code session logs, in a web dashboard and as an MCP server that lets Claude answer questions about its own Anthropic API spend.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node >=20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)
![Runs locally](https://img.shields.io/badge/runs-locally-success.svg)
![MCP server](https://img.shields.io/badge/MCP-server-8A2BE2.svg)
![Claude Code](https://img.shields.io/badge/for-Claude%20Code-D97757.svg)

<p align="center">
  <img src="docs/screenshots/overview.png" width="49%" alt="Overview, light theme">
  <img src="docs/screenshots/overview-dark.png" width="49%" alt="Overview, dark theme">
</p>

<sub>Screenshots use synthetic demo data.</sub>

## Try it in 30 seconds

```bash
git clone https://github.com/sukenshah/claude-code-analyzer.git
cd claude-code-analyzer
npm install
npm run demo
```

Open <http://localhost:3738>. The demo generates synthetic Claude Code logs into `.demo/` and serves the app against them. It never touches your real `~/.claude`.

### Point it at your own logs

```bash
npm run dev
```

Open <http://localhost:3737>. It reads `~/.claude/projects/` (read-only). The first scan shows a progress splash; later runs only re-parse files that changed.

## Questions it answers

- **Which prompt cost me $12?** Per-prompt cost, with the turns, tool calls and subagents behind it. See [Session story](#session-story) and the session page.
- **Are my subagents worth it?** Spend share, cost by agent type, requested vs actual model. See [Agents & Automation](#agents--automation).
- **Why do I keep hitting the context limit?** Compaction frequency, tokens lost, CLAUDE.md overhead, memory size. See [Context & Memory](#context--memory).
- **When do I burn the most?** Daily burn, week-over-week, projected month, hour-of-day patterns. See [Spend](#spend) and [Time & Activity](#time--activity).
- **How far is my cost from what Claude Code reports?** Per-model and per-session reconciliation. See [FAQ](#faq).
- **Which skills and plugins pay for themselves?** Invocations, prompt cost, listing overhead, listed-but-never-used. See [Agents & Automation](#agents--automation).
- **What did I actually type last Tuesday?** Search your whole prompt history, each hit linked to its session and cost. See [Prompt history](#prompt-history).
- **Is the cache doing its job?** Cache hit rate, cache-miss waste, thinking drops that force rebuilds. See [Overview](#overview).

## Feature tour

### Overview

Total spend, tokens, cache efficiency, cost by project and model, burn rate, and a cross-model "what if this ran on another model" simulator.

![Overview](docs/screenshots/overview.png)

### Spend

Where the money went: by project, model, effort level, and context size, plus the trend and forecast.

![Spend](docs/screenshots/spend.png)

### Time & Activity

When you work, how long Claude takes (thinking vs tool time vs streaming), turn cadence and turn durations.

![Time & Activity](docs/screenshots/time.png)

### Agents & Automation

Subagent cost share and model mismatches, background and scheduled tasks, skill and plugin ROI, hooks and permission modes.

![Agents & Automation](docs/screenshots/agents.png)

### Context & Memory

Compaction events (idle vs mid-work, rebuild cost), context-limit hits, instruction files loaded per session, and auto-memory health.

![Context & Memory](docs/screenshots/context.png)

### Quality & Output

Success rate, friction, helpfulness, and productivity ROI: $ per commit, per file, per 100 lines.

![Quality & Output](docs/screenshots/quality.png)

<details>
<summary><b>Prompt history</b>: search everything you typed</summary>

<a name="prompt-history"></a>

Text or regex search over `history.jsonl`, filtered by project and date. Each hit links to its session and, when it can be matched, to the cost of that prompt.

![Prompt history](docs/screenshots/history.png)

</details>

<details>
<summary><b>Session story</b>: one session as a timeline</summary>

<a name="session-story"></a>

Recaps, titles, compactions, resumes and each prompt in order, with per-turn tokens and cost.

![Session story](docs/screenshots/session.png)

</details>

<details>
<summary><b>Plans</b>: read the plan files Claude wrote</summary>

Browse the plan files in `~/.claude/plans` without leaving the app.

![Plans](docs/screenshots/plans.png)

</details>

## Ask Claude about your usage

The same analytics are exposed as an MCP server (stdio), so Claude Code can answer cost questions itself. Build it, then register it in a project's `.mcp.json`:

```bash
npm run build:mcp
```

```json
{
  "mcpServers": {
    "usage-analyzer": {
      "command": "node",
      "args": ["<PATH_TO>/claude-code-analyzer/packages/mcp/dist/index.js"]
    }
  }
}
```

This repo already ships a `.mcp.json`, so the tools are available when you work inside it.

| Group | Tools |
| --- | --- |
| Spend | `get_usage_summary`, `get_project_breakdown`, `get_spend_trend`, `get_model_breakdown`, `get_long_term_history`, `get_cost_reconciliation` |
| Sessions | `get_session_list`, `get_session_detail`, `get_active_sessions`, `search_prompt_history` |
| Context | `get_compaction_stats`, `get_context_limit_stats`, `get_context_tax`, `get_memory_overview` |
| Efficiency | `get_efficiency_insights`, `get_api_request_stats`, `get_code_churn`, `get_recommendations` |
| Agents and automation | `get_subagent_analytics`, `get_skill_analytics`, `get_background_tasks`, `get_artifact_analytics`, `search_artifacts` |
| Quality and ROI | `get_session_quality`, `get_productivity_roi` |
| Maintenance | `refresh_cache` |

Try asking:

- "What did I spend this week, and which project drove it?"
- "Show my five most expensive prompts and why they cost so much."
- "Are any of my subagents running a different model than I asked for?"
- "Which skills did I never invoke, and what do they cost me in context?"

For a one-command report, run the `/usage-report` skill (in `.claude/skills/usage-report`) from any session that has the `usage-analyzer` MCP configured.

## How it compares

[ccusage](https://github.com/ryoppippi/ccusage) is a popular CLI for Claude Code token usage and cost. It is fast, installs with `npx ccusage@latest`, and covers daily, weekly, monthly and per-session reports, 5-hour billing blocks, a Claude Code statusline, JSON output and an offline pricing mode. It also reads logs from many other coding agents. If you want a quick number in your terminal, it is a great choice.

This project is a local web app plus MCP server aimed at the "why did it cost that" questions:

| | ccusage | Claude Code Analyzer |
| --- | --- | --- |
| Interface | CLI (tables, JSON), statusline | Web dashboard and MCP server |
| Time views | Daily, weekly, monthly, session, 5-hour blocks | Same totals plus per-prompt and per-turn cost, session timeline, hour-of-day patterns |
| Agents covered | Claude Code and many others | Claude Code only |
| Cost reconciliation vs Claude Code's own figure | No | Yes, per model and per session |
| Context tax, compaction and context-limit analysis | No | Yes |
| Subagent, skill and plugin ROI | No | Yes |
| Recommendations with estimated $ savings | No | Yes |
| Session quality (facets), productivity ROI | No | Yes |
| Prompt-history and artifact search | No | Yes |
| MCP tools for Claude Code | None documented in its README | 26 tools |

The two complement each other: use ccusage for fast terminal reports across agents, and this analyzer when you want to dig into a specific session, prompt or habit.

## Privacy

- Everything runs on your machine. No telemetry, no accounts, no outbound requests.
- `~/.claude` is read-only. The analyzer never writes to it.
- The only thing it writes is its cache at `~/.claude-analyzer/cache.db`.
- The server accepts localhost only, with Host and Origin checks against DNS rebinding and cross-site requests.
- Demo data is synthetic.

## How it works

```
~/.claude/projects/*.jsonl  ->  packages/analyzer (parser + SQLite cache)  ->  next-app (UI + API, :3737)
                                                                          \->  packages/mcp (MCP server, stdio)
```

The parser turns each JSONL log into turns, prompts and session metadata, prices them from a local pricing table, and caches the result keyed by file mtime and size, so only changed files are re-parsed. The web app and the MCP server share the same analyzer package.

See [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md), [docs/ROADMAP.md](docs/ROADMAP.md) and [docs/UX_AUDIT.md](docs/UX_AUDIT.md).

## Configuration

All optional; defaults point at your real `~/.claude`.

| Variable | Purpose |
| --- | --- |
| `CLAUDE_HOME_DIR` | Claude Code home (default `~/.claude`) |
| `CLAUDE_DATA_DIR` | Session logs directory (default `<home>/projects`) |
| `CLAUDE_HISTORY_FILE` | Prompt history file (default `<home>/history.jsonl`) |
| `CLAUDE_JOBS_DIR` | Scheduled jobs directory |
| `CLAUDE_SESSIONS_DIR` | Live session registry directory |
| `CLAUDE_STATS_CACHE_FILE` | Claude Code `stats-cache.json` |
| `CLAUDE_ANALYZER_CACHE_DIR` | Where the SQLite cache lives (default `~/.claude-analyzer`) |
| `NEXT_DIST_DIR` | Next.js build output directory |
| `CLAUDE_ANALYZER_SCAN_DELAY_MS` | Artificial per-file scan delay, for testing the progress splash |

`PORT=4000 npm run demo` changes the demo port.

## FAQ

**How accurate is the cost?**
Costs are computed from token usage in the logs and a pricing table (`packages/analyzer/src/cost.ts`). Expect a few percent difference from Claude Code's own figure: it reports per process and resets on resume, and any turns after a process's last flush (a still-running or crashed session) are an "unreported tail", not drift. The Cost reconciliation view and `get_cost_reconciliation` show both numbers per model and per session.

**Why don't my numbers match the Anthropic console exactly?**
Cache-write tiers (5-minute vs 1-hour), subagent attribution and rounding all differ slightly, and logs only cover what is still on disk.

**Does it work on old logs?**
Only as far back as your retained JSONL files. The stats cache can extend token counts (no cost) further back.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md). Quick check:

```bash
npm install
npm run build
npm test -w packages/analyzer
npm test -w packages/mcp
(cd next-app && npx vitest run)
```

Roadmap and status live in [docs/ROADMAP.md](docs/ROADMAP.md).

## License

[MIT](LICENSE)
