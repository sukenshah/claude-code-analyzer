# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.0.0] - 2026-12-13

### Added
- Token usage and cost per session, prompt, turn and project, computed from Claude Code JSONL logs with a local SQLite cache that only re-parses changed files.
- Web dashboard (Ledger design system, light and dark): Overview, Sessions, Spend, Context & Memory, Agents & Automation, Time & Activity, Quality & Output, Prompt history, Plans and Claude insights.
- MCP server with 26 tools so Claude Code can answer questions about its own usage and cost.
- Cost reconciliation against Claude Code's self-reported cost, per model and per session, with unreported-tail handling.
- Cache analysis: cache-miss waste, thinking-drop and cache-break forensics, latency breakdown, cross-model cost simulator.
- Subagent analytics (cost by type, requested vs actual model) and skill and plugin ROI.
- Context analysis: compaction stats, context-limit hits, CLAUDE.md and memory load tracking, memory explorer, and context tax (hooks, tool listings, MCP instructions priced per source).
- Session timeline with recaps, background and scheduled task analytics, live sessions, permission-mode timeline, code churn and edit thrash, API request shape, and long-term history from the stats cache.
- Session quality and productivity ROI: success rate, friction, $ per commit, per file and per 100 lines.
- Your-edits-vs-Claude's analytics.
- Recommendations with estimated dollar savings and confidence.
- Prompt history search (text or regex) and artifact search, with hits linked to session and cost.
- Demo mode (`npm run demo`) with synthetic data, and a first-run splash with scan progress.

### Fixed
- Cache-write over-count and per-process cost reconciliation windows.
- Verified model pricing, including fallback pricing flagged by Claude Code.
- Latency shares no longer count subagent or overlapping tool time as main-thread wall time.
- Time-window filters now clip sessions to the window instead of including whole sessions.
- Context-tax overcount and instruction-load double counting on compaction or resume.

### Security
- Sanitised rendered markdown to close a stored XSS.
- Localhost-only access with Host and Origin checks against DNS rebinding and cross-site requests; regex search guarded against ReDoS; https-only artifact links.
