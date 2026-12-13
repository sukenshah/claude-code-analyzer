import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { analyze, formatCost, simulateCost, isKnownModel, getActiveSessions, getLiveSessionView, readStatsCache, buildLongTermHistory, buildEfficiencyInsights, buildPermissionModeStats, buildCompactionQuality, buildCostReconciliation, buildSubagentAnalytics, buildSkillAnalytics, buildContextTax, buildArtifactAnalytics, searchArtifacts, buildBackgroundAnalytics, buildCodeChurn, buildHumanEdits, readFileHistoryStats, buildApiRequestStats, searchPrompts, buildInstructionLoadAnalytics, buildRecommendations, clipSessions, readProjectMemory, resolveClaudeProjectsDir, getProjectName } from "@claude-analyzer/analyzer";
import type { AnalysisResult } from "@claude-analyzer/analyzer";

let cachedResult: AnalysisResult | null = null;

export async function getResult(forceRefresh = false): Promise<AnalysisResult> {
  if (!cachedResult || forceRefresh) {
    cachedResult = await analyze(forceRefresh);
  }
  return cachedResult;
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function cutoffDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

export function setCachedResult(r: AnalysisResult | null): void {
  cachedResult = r;
}

export function fmtPct(n: number): string {
  return `${n.toFixed(0)}%`;
}

// ── Session-quality facet/meta files (written by Claude Code) ─────────────────

interface FacetFile {
  session_id: string;
  outcome?: string;
  claude_helpfulness?: string;
  session_type?: string;
  friction_counts?: Record<string, number>;
  friction_detail?: string;
  primary_success?: string;
  brief_summary?: string;
  user_satisfaction_counts?: Record<string, number>;
  goal_categories?: Record<string, number>;
}

interface MetaFile {
  session_id: string;
  project_path?: string;
  start_time?: string;
  duration_minutes?: number;
  uses_task_agent?: boolean;
  uses_mcp?: boolean;
  uses_web_search?: boolean;
  uses_web_fetch?: boolean;
  git_commits?: number;
  git_pushes?: number;
  files_modified?: number;
  lines_added?: number;
  lines_removed?: number;
  tool_counts?: Record<string, number>;
  tool_errors?: number;
}

function readUsageDataDir<T>(sub: string): T[] {
  const dir = join(process.env.CLAUDE_HOME_DIR || join(homedir(), ".claude"), "usage-data", sub);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n: string) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const out: T[] = [];
  for (const n of names) {
    try {
      out.push(JSON.parse(readFileSync(join(dir, n), "utf-8")) as T);
    } catch {
      /* skip malformed file */
    }
  }
  return out;
}

const ACHIEVED = new Set(["fully_achieved", "mostly_achieved"]);

function distroLines(counts: Record<string, number>, indent = "  "): string[] {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (total === 0) return [`${indent}(none)`];
  return entries.map(([k, v]) => {
    const label = k.replace(/_/g, " ");
    const pct = ((v / total) * 100).toFixed(0);
    const bar = "█".repeat(Math.max(1, Math.round((v / total) * 20)));
    return `${indent}${label.padEnd(28)} ${String(v).padStart(4)}  ${pct.padStart(3)}%  ${bar}`;
  });
}

export function registerTools(server: McpServer): void {
  // ── get_usage_summary ───────────────────────────────────────────────────────

  server.registerTool(
    "get_usage_summary",
    {
      description:
        "Get total token usage and cost breakdown for all Claude Code sessions. " +
        "Optionally filter to a specific project or time window.",
      inputSchema: {
        project: z.string().optional().describe("Project name to filter (e.g. 'payments-api'). Omit for all projects."),
        days: z.number().optional().default(30).describe("Lookback window in days (default 30). Use 0 for all time."),
      },
    },
    async (input) => {
      const result = await getResult();
      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;

      let turns = result.allTurns;
      if (cutoff) turns = turns.filter((t) => t.timestamp.slice(0, 10) >= cutoff);
      if (input.project) {
        turns = turns.filter((t) =>
          t.projectKey.toLowerCase().includes(input.project!.toLowerCase())
        );
      }

      if (!turns.length) {
        return { content: [{ type: "text", text: "No data found for the given filters." }] };
      }

      let inputT = 0, outputT = 0, cacheWrite = 0, cacheRead = 0, cost = 0;
      const sessions = new Set<string>();
      for (const t of turns) {
        inputT += t.usage.input_tokens;
        outputT += t.usage.output_tokens;
        cacheWrite += t.usage.cache_creation_input_tokens;
        cacheRead += t.usage.cache_read_input_tokens;
        cost += t.cost.totalCost;
        sessions.add(t.sessionId);
      }

      const totalTokens = inputT + outputT + cacheWrite + cacheRead;
      const cacheHitRate = totalTokens > 0 ? ((cacheRead / totalTokens) * 100).toFixed(1) : "0.0";
      const scope = input.project ? `project: ${input.project}` : "all projects";
      const window = input.days && input.days > 0 ? `last ${input.days} days` : "all time";

      const text = [
        `Usage Summary (${scope}, ${window})`,
        ``,
        `Sessions:         ${sessions.size}`,
        `API turns:        ${turns.length}`,
        ``,
        `Tokens:`,
        `  Input:          ${fmtTokens(inputT)}`,
        `  Output:         ${fmtTokens(outputT)}`,
        `  Cache write:    ${fmtTokens(cacheWrite)}`,
        `  Cache read:     ${fmtTokens(cacheRead)}  (${cacheHitRate}% of total)`,
        ``,
        `Estimated cost:   ${formatCost(cost)}`,
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_project_breakdown ───────────────────────────────────────────────────

  server.registerTool(
    "get_project_breakdown",
    {
      description: "List all Claude Code projects ranked by cost, token usage, or session count.",
      inputSchema: {
        sort_by: z.enum(["cost", "tokens", "sessions"]).optional().default("cost"),
        limit: z.number().optional().default(10),
      },
    },
    async (input) => {
      const result = await getResult();
      const projects = [...result.projects.values()];

      projects.sort((a, b) => {
        if (input.sort_by === "sessions") return b.sessionCount - a.sessionCount;
        if (input.sort_by === "tokens") {
          const at = a.totals.input_tokens + a.totals.output_tokens;
          const bt = b.totals.input_tokens + b.totals.output_tokens;
          return bt - at;
        }
        return b.totalCost - a.totalCost;
      });

      const top = projects.slice(0, input.limit ?? 10);
      const rows = top.flatMap((p, i) => {
        const t = p.totals;
        const tokens = fmtTokens(t.input_tokens + t.output_tokens + t.cache_creation_input_tokens + t.cache_read_input_tokens);
        const main = `${String(i + 1).padStart(2)}. ${p.projectName.padEnd(30)} ${p.sessionCount.toString().padStart(4)} sessions  ${tokens.padStart(8)} tokens  ${formatCost(p.totalCost)}`;
        const md = p.claudeMd;
        if (md.files.length === 0) return [main];
        const mdLine = `    ${"".padEnd(30)} CLAUDE.md: ${fmtTokens(md.totalEstimatedTokens)} tokens/session  ${formatCost(md.totalPerSessionCostUsd)}/session  (~${formatCost(md.totalPerSessionCostUsd * p.sessionCount)} cumulative)`;
        return [main, mdLine];
      });

      const text = [
        `Project Breakdown (sorted by ${input.sort_by ?? "cost"}, top ${top.length})`,
        ``,
        `    ${"Project".padEnd(30)} Sessions   Tokens       Cost`,
        `    ${"─".repeat(65)}`,
        ...rows,
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_session_list ────────────────────────────────────────────────────────

  server.registerTool(
    "get_session_list",
    {
      description: "List sessions for a project with per-session cost and token counts.",
      inputSchema: {
        project: z.string().describe("Project name (e.g. 'payments-api')"),
        sort_by: z.enum(["cost", "tokens", "date"]).optional().default("date"),
        limit: z.number().optional().default(20),
      },
    },
    async (input) => {
      const result = await getResult();
      const project = [...result.projects.values()].find((p) =>
        p.projectKey.toLowerCase().includes(input.project.toLowerCase()) ||
        p.projectName.toLowerCase().includes(input.project.toLowerCase())
      );

      if (!project) {
        const names = [...result.projects.values()].map((p) => p.projectName).join(", ");
        return { content: [{ type: "text", text: `Project '${input.project}' not found. Available: ${names}` }] };
      }

      let sessions = [...project.sessions];
      if (input.sort_by === "cost") sessions.sort((a, b) => b.totalCost - a.totalCost);
      else if (input.sort_by === "tokens") {
        sessions.sort((a, b) => {
          const at = a.totals.input_tokens + a.totals.output_tokens;
          const bt = b.totals.input_tokens + b.totals.output_tokens;
          return bt - at;
        });
      } else {
        sessions.sort((a, b) => b.lastTimestamp.localeCompare(a.lastTimestamp));
      }

      const top = sessions.slice(0, input.limit ?? 20);
      const rows = top.map((s) => {
        const date = s.lastTimestamp.slice(0, 16).replace("T", " ");
        const t = s.totals;
        const tokens = fmtTokens(t.input_tokens + t.output_tokens);
        const sub = s.hasSubagents ? ` [+${s.subagentCount} subagents]` : "";
        return `${s.sessionId.slice(0, 8)}  ${date}  ${s.turns.length.toString().padStart(3)} turns  ${tokens.padStart(7)} tokens  ${formatCost(s.totalCost)}${sub}`;
      });

      const text = [
        `Sessions for ${project.projectName} (${sessions.length} total, showing ${top.length})`,
        ``,
        `SessionID  Date              Turns  Tokens    Cost`,
        `${"─".repeat(65)}`,
        ...rows,
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_session_detail ──────────────────────────────────────────────────────

  server.registerTool(
    "get_session_detail",
    {
      description: "Get full detail for a session including token breakdown, API errors and median turn duration (when recorded), and optional per-API-turn stats.",
      inputSchema: {
        session_id: z.string().describe("Session UUID (or first 8 chars)"),
        include_turns: z.boolean().optional().default(false).describe("Include per-turn token breakdown (can be verbose)"),
      },
    },
    async (input) => {
      const result = await getResult();
      const session = [...result.sessions.values()].find((s) =>
        s.sessionId === input.session_id || s.sessionId.startsWith(input.session_id)
      );

      if (!session) {
        return { content: [{ type: "text", text: `Session '${input.session_id}' not found.` }], isError: true };
      }

      const t = session.totals;
      const totalTokens = t.input_tokens + t.output_tokens + t.cache_creation_input_tokens + t.cache_read_input_tokens;
      const cacheHitRate = totalTokens > 0 ? ((t.cache_read_input_tokens / totalTokens) * 100).toFixed(1) : "0.0";

      const lines = [
        `Session: ${session.sessionId}`,
        `Project: ${session.projectName}`,
        `Date:    ${session.firstTimestamp.slice(0, 16).replace("T", " ")} → ${session.lastTimestamp.slice(0, 16).replace("T", " ")} UTC`,
        `Turns:   ${session.turns.length}${session.hasSubagents ? ` (includes ${session.subagentCount} subagent(s))` : ""}`,
        ``,
        `Token Breakdown:`,
        `  Input:       ${fmtTokens(t.input_tokens)}`,
        `  Output:      ${fmtTokens(t.output_tokens)}`,
        `  Cache write: ${fmtTokens(t.cache_creation_input_tokens)}`,
        `  Cache read:  ${fmtTokens(t.cache_read_input_tokens)}  (${cacheHitRate}% cache hit rate)`,
        ``,
        `Estimated Cost: ${formatCost(session.totalCost)}`,
      ];

      const apiErrs = session.meta.apiErrorCount ?? 0;
      if (apiErrs > 0) lines.push(`API errors: ${apiErrs}`);
      const durs = [...(session.meta.turnDurationsMs ?? [])].sort((a, b) => a - b);
      if (durs.length > 0) {
        const mid = durs.length >> 1;
        const med = durs.length % 2 ? durs[mid] : (durs[mid - 1] + durs[mid]) / 2;
        lines.push(`Turn duration median: ${(med / 1000).toFixed(1)}s  (${durs.length} turns timed)`);
      }

      const pmt = session.meta.permissionTimeline ?? [];
      if (pmt.length > 0) {
        const pms = buildPermissionModeStats([session]);
        lines.push(``, `Permission modes: ${pmt.length - 1} change(s)  ` + pms.rows.map((r) => `${r.mode} ${formatCost(r.cost)} (${r.turns} turns)`).join(", "));
        if (pmt.length > 1) lines.push(`  timeline: ` + pmt.slice(0, 12).map((c) => `${c.ts.slice(11, 16)} ${c.mode}`).join(" → ") + (pmt.length > 12 ? " …" : ""));
      }
      const tl = session.meta.timeline ?? [];
      if (tl.length > 0) {
        const clipT = (x: string | undefined, n: number) => { const v = (x ?? "").replace(/\s+/g, " ").trim(); return v.length > n ? v.slice(0, n - 1) + "…" : v; };
        const when = (ts: string) => ts.slice(0, 16).replace("T", " ");
        const prompts = tl.filter((e) => e.kind === "prompt").length;
        lines.push(``, `Timeline: ${prompts} prompts`);
        const titles = tl.filter((e) => e.kind === "title" || e.kind === "custom_title");
        for (const e of titles.slice(-3)) lines.push(`  ${when(e.ts)}  ${e.kind === "custom_title" ? "custom title" : "title"}: ${clipT(e.text, 100)}`);
        const names = [...new Set(tl.filter((e) => e.kind === "agent_name").map((e) => e.text))];
        if (names.length) lines.push(`  agent name: ${names.map((n) => clipT(n, 60)).join(", ")}`);
        const recaps = tl.filter((e) => e.kind === "recap");
        for (const e of recaps.slice(-5)) lines.push(`  ${when(e.ts)}  recap: ${clipT(e.text, 300)}`);
        if (recaps.length > 5) lines.push(`  (${recaps.length - 5} earlier recaps omitted)`);
      }

      if (input.include_turns) {
        lines.push(``, `Per-Turn Breakdown:`);
        lines.push(`${"Turn".padEnd(4)}  ${"Time".padEnd(16)}  ${"Model".padEnd(20)}  In       Out      Cost`);
        lines.push("─".repeat(80));
        const topLevel = session.turns.filter((turn) => !turn.isSubagent);
        topLevel.forEach((turn, i) => {
          const time = turn.timestamp.slice(11, 16);
          const model = turn.model.replace("claude-", "").slice(0, 18);
          lines.push(
            `${String(i + 1).padStart(4)}  ${time.padEnd(16)}  ${model.padEnd(20)}  ${fmtTokens(turn.usage.input_tokens).padStart(7)}  ${fmtTokens(turn.usage.output_tokens).padStart(7)}  ${formatCost(turn.cost.totalCost)}`
          );
        });
      }

      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  // ── get_spend_trend ─────────────────────────────────────────────────────────

  server.registerTool(
    "get_spend_trend",
    {
      description:
        "Analyze spend trends: daily burn rate, week-over-week comparison, and projected monthly spend. " +
        "Use this to understand if usage is growing and estimate end-of-month costs.",
      inputSchema: {
        days: z.number().optional().default(30).describe("Lookback window for the daily chart in days (default 30). Use 0 for all time."),
        project: z.string().optional().describe("Project name to filter. Omit for all projects."),
      },
    },
    async (input) => {
      const result = await getResult();
      let turns = result.allTurns;
      if (input.project) {
        turns = turns.filter((t) =>
          t.projectKey.toLowerCase().includes(input.project!.toLowerCase())
        );
      }

      if (!turns.length) {
        return { content: [{ type: "text", text: "No data found for the given filters." }] };
      }

      const dailyMap = new Map<string, number>();
      for (const t of turns) {
        const date = t.timestamp.slice(0, 10);
        dailyMap.set(date, (dailyMap.get(date) ?? 0) + t.cost.totalCost);
      }

      const now = new Date();
      const today = now.toISOString().slice(0, 10);
      const DAY = 86400000;

      const last7 = Array.from({ length: 7 }, (_, i) =>
        new Date(Date.now() - i * DAY).toISOString().slice(0, 10)
      );
      const prev7 = Array.from({ length: 7 }, (_, i) =>
        new Date(Date.now() - (i + 7) * DAY).toISOString().slice(0, 10)
      );

      const thisWeekCost = last7.reduce((s, d) => s + (dailyMap.get(d) ?? 0), 0);
      const prevWeekCost = prev7.reduce((s, d) => s + (dailyMap.get(d) ?? 0), 0);
      const avgDaily7 = thisWeekCost / 7;
      const weekDelta = prevWeekCost > 0
        ? ((thisWeekCost - prevWeekCost) / prevWeekCost) * 100
        : null;

      const monthPrefix = today.slice(0, 7);
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const dayOfMonth = now.getDate();
      const monthSoFar = [...dailyMap.entries()]
        .filter(([d]) => d.startsWith(monthPrefix))
        .reduce((s, [, c]) => s + c, 0);
      const projectedMonth = dayOfMonth > 0 ? (monthSoFar / dayOfMonth) * daysInMonth : 0;

      const peakEntry = [...dailyMap.entries()].sort((a, b) => b[1] - a[1])[0];
      const peakCost = peakEntry?.[1] ?? 1;

      const allDates = [...dailyMap.keys()].sort();
      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;
      const recentDates = cutoff ? allDates.filter((d) => d >= cutoff) : allDates;
      const rows = recentDates.map((d) => {
        const cost = dailyMap.get(d)!;
        const bar = "█".repeat(Math.max(1, Math.round((cost / peakCost) * 20)));
        return `  ${d}  ${formatCost(cost).padStart(8)}  ${bar}`;
      });

      const deltaStr = weekDelta !== null
        ? `${weekDelta > 0 ? "▲" : "▼"} ${Math.abs(weekDelta).toFixed(1)}% ${weekDelta > 0 ? "more" : "less"} than prior week`
        : "n/a (no prior week data)";

      const scope = input.project ? `project: ${input.project}` : "all projects";
      const text = [
        `Spend Trend (${scope})`,
        ``,
        `── Burn Rate ─────────────────────────────────────────`,
        `7-day avg:        ${formatCost(avgDaily7)}/day`,
        `This week (7d):   ${formatCost(thisWeekCost)}`,
        `Prior week (7d):  ${formatCost(prevWeekCost)}`,
        `Trend:            ${deltaStr}`,
        ``,
        `── This Month (${monthPrefix}) ────────────────────────`,
        `Spent so far:     ${formatCost(monthSoFar)}  (${dayOfMonth} of ${daysInMonth} days elapsed)`,
        `Projected total:  ${formatCost(projectedMonth)}`,
        ``,
        peakEntry ? `── Peak Day ──────────────────────────────────────────` : "",
        peakEntry ? `${peakEntry[0]}  ${formatCost(peakEntry[1])}` : "",
        ``,
        `── Daily (last ${recentDates.length} days) ───────────────────────────`,
        ...rows,
      ].filter(Boolean).join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_model_breakdown ──────────────────────────────────────────────────────

  server.registerTool(
    "get_model_breakdown",
    {
      description:
        "Show cost and token share per model, plus a cost simulator showing what your usage would have cost " +
        "on a different model (default: claude-sonnet-5-5) and a comparison across current models (haiku-5-5, sonnet-5-5, opus-5-5, fable-5-2) using analyzer pricing. " +
        "Models without known pricing are marked (estimated pricing).",
      inputSchema: {
        compare_to: z.string().optional().default("claude-sonnet-5-5")
          .describe("Model to simulate costs against (default: claude-sonnet-5-5)."),
        days: z.number().optional().default(0).describe("Lookback window in days (default 0 = all time)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;

      let turns = result.allTurns;
      if (cutoff) turns = turns.filter((t) => t.timestamp.slice(0, 10) >= cutoff);

      if (!turns.length) {
        return { content: [{ type: "text", text: "No data found for the given filters." }] };
      }

      // Aggregate usage + cost per model from actual turns (respects cutoff)
      const byModel = new Map<string, { input: number; output: number; cacheWrite: number; cacheRead: number; actualCost: number }>();
      for (const t of turns) {
        const m = t.model === "<synthetic>" ? null : t.model;
        if (!m) continue;
        const e = byModel.get(m) ?? { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, actualCost: 0 };
        e.input     += t.usage.input_tokens;
        e.output    += t.usage.output_tokens;
        e.cacheWrite += t.usage.cache_creation_input_tokens;
        e.cacheRead  += t.usage.cache_read_input_tokens;
        e.actualCost += t.cost.totalCost;
        byModel.set(m, e);
      }

      const totalCost = [...byModel.values()].reduce((s, e) => s + e.actualCost, 0);
      const totalTokens = [...byModel.values()].reduce((s, e) => s + e.input + e.output + e.cacheWrite + e.cacheRead, 0);

      const compareTo = input.compare_to ?? "claude-sonnet-5-5";
      const usageOf = (e: { input: number; output: number; cacheWrite: number; cacheRead: number }) => ({
        input_tokens: e.input, output_tokens: e.output, cache_creation_input_tokens: e.cacheWrite, cache_read_input_tokens: e.cacheRead,
      });

      // Sort by actual cost descending
      const rows = [...byModel.entries()]
        .sort((a, b) => b[1].actualCost - a[1].actualCost)
        .map(([model, e]) => {
          const tokens = e.input + e.output + e.cacheWrite + e.cacheRead;
          const costPct = totalCost > 0 ? (e.actualCost / totalCost * 100).toFixed(1) : "0.0";
          const tokenPct = totalTokens > 0 ? (tokens / totalTokens * 100).toFixed(1) : "0.0";

          const simCost = simulateCost(usageOf(e), compareTo);
          const savings = e.actualCost - simCost;
          const isCompareTo = model === compareTo || model.startsWith(compareTo);
          const simStr = isCompareTo ? "  (baseline)" : `  → ${formatCost(simCost)} on ${compareTo.replace("claude-", "")}  ${savings > 0.01 ? `saves ${formatCost(savings)}` : savings < -0.01 ? `costs ${formatCost(-savings)} more` : "≈ same"}`;

          return [
            `  ${(model.replace("claude-", "") + (isKnownModel(model) ? "" : " (estimated pricing)")).padEnd(32)} ${formatCost(e.actualCost).padStart(10)}  ${costPct.padStart(5)}%  ${fmtTokens(tokens).padStart(7)} tokens  ${tokenPct.padStart(5)}%`,
            `  ${"".padEnd(32)} ${simStr}`,
          ].join("\n");
        });

      const simTotal = [...byModel.entries()].reduce((s, [, e]) => {
        return s + simulateCost(usageOf(e), compareTo);
      }, 0);
      const totalSavings = totalCost - simTotal;

      const compareModels = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-fable-5-2"];
      const compareRows = compareModels.map((m) => {
        const tot = [...byModel.values()].reduce((a, e) => a + simulateCost(usageOf(e), m), 0);
        return `  ${(m.replace("claude-", "") + (isKnownModel(m) ? "" : " (estimated pricing)")).padEnd(32)} ${formatCost(tot).padStart(10)}  (${tot <= totalCost ? "-" : "+"}${totalCost > 0 ? (Math.abs(tot - totalCost) / totalCost * 100).toFixed(1) : "0.0"}% vs actual)`;
      });

      const window = input.days && input.days > 0 ? `last ${input.days} days` : "all time";
      const text = [
        `Model Breakdown (${window})`,
        ``,
        `  ${"Model".padEnd(32)} ${"Actual Cost".padStart(10)}  Share   Tokens          Share`,
        `  ${"─".repeat(80)}`,
        rows.join("\n"),
        `  ${"─".repeat(80)}`,
        `  ${"TOTAL".padEnd(32)} ${formatCost(totalCost).padStart(10)}  100%    ${fmtTokens(totalTokens).padStart(7)} tokens  100%`,
        ``,
        `── If everything ran on ${compareTo.replace("claude-", "")} ────────────────────────────────`,
        `  Simulated total:  ${formatCost(simTotal)}`,
        totalSavings > 0.01
          ? `  Potential savings: ${formatCost(totalSavings)}  (${(totalSavings / totalCost * 100).toFixed(1)}% cheaper)`
          : totalSavings < -0.01
          ? `  Additional cost:   ${formatCost(-totalSavings)}  (${(-totalSavings / totalCost * 100).toFixed(1)}% more expensive)`
          : `  Cost is approximately the same.`,
        ``,
        `── Same usage on current models ──────────────────────`,
        ...compareRows,
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_session_quality ──────────────────────────────────────────────────────

  server.registerTool(
    "get_session_quality",
    {
      description:
        "Qualitative session scoring Claude Code writes per session: success rate (goals achieved), " +
        "friction rate, outcome/helpfulness distributions, feature adoption (sub-agents/MCP/web), and " +
        "the most friction-heavy sessions with Claude's own notes on what went wrong. " +
        "Reads facet + session-meta files from ~/.claude/usage-data.",
      inputSchema: {
        days: z.number().optional().default(0).describe("Lookback window in days by session start time (default 0 = all time)."),
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
      },
    },
    async (input) => {
      const facets = readUsageDataDir<FacetFile>("facets");
      const metas = readUsageDataDir<MetaFile>("session-meta");
      if (facets.length === 0 && metas.length === 0) {
        return { content: [{ type: "text", text: "No session-quality data found in ~/.claude/usage-data/. Claude Code writes these facet files automatically over time." }] };
      }

      const metaById = new Map<string, MetaFile>();
      for (const m of metas) if (m.session_id) metaById.set(m.session_id, m);

      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;
      const projQ = input.project?.toLowerCase();

      // Cost lookup from analyzer cache (best effort).
      const result = await getResult();

      const matches = (sid: string): boolean => {
        const m = metaById.get(sid);
        if (cutoff) {
          const start = m?.start_time?.slice(0, 10);
          if (!start || start < cutoff) return false;
        }
        if (projQ) {
          const rec = result.sessions.get(sid);
          const name = (rec?.projectName ?? m?.project_path ?? "").toLowerCase();
          if (!name.includes(projQ)) return false;
        }
        return true;
      };

      const scoredFacets = facets.filter((f) => f.session_id && matches(f.session_id));
      if (scoredFacets.length === 0) {
        return { content: [{ type: "text", text: "No scored sessions match the given filters." }] };
      }

      const outcomeCounts: Record<string, number> = {};
      const helpfulnessCounts: Record<string, number> = {};
      const frictionCounts: Record<string, number> = {};
      const satisfactionCounts: Record<string, number> = {};
      let frictionSessions = 0;
      let achievedCostSum = 0, achievedCount = 0, notAchievedCostSum = 0, notAchievedCount = 0;
      const frictionFeed: Array<{ name: string; outcome: string; types: string[]; detail: string }> = [];

      for (const f of scoredFacets) {
        if (f.outcome) outcomeCounts[f.outcome] = (outcomeCounts[f.outcome] ?? 0) + 1;
        if (f.claude_helpfulness) helpfulnessCounts[f.claude_helpfulness] = (helpfulnessCounts[f.claude_helpfulness] ?? 0) + 1;
        const types = Object.keys(f.friction_counts ?? {});
        for (const [k, v] of Object.entries(f.friction_counts ?? {})) frictionCounts[k] = (frictionCounts[k] ?? 0) + v;
        for (const [k, v] of Object.entries(f.user_satisfaction_counts ?? {})) satisfactionCounts[k] = (satisfactionCounts[k] ?? 0) + v;
        if (types.length > 0) frictionSessions++;

        const cost = result.sessions.get(f.session_id)?.totalCost ?? 0;
        if (f.outcome) {
          if (ACHIEVED.has(f.outcome)) { achievedCostSum += cost; achievedCount++; }
          else { notAchievedCostSum += cost; notAchievedCount++; }
        }
        if (f.friction_detail && f.friction_detail.trim()) {
          const rec = result.sessions.get(f.session_id);
          frictionFeed.push({
            name: rec?.projectName ?? (f.session_id.slice(0, 8)),
            outcome: f.outcome ?? "unknown",
            types,
            detail: f.friction_detail.trim(),
          });
        }
      }

      const scored = scoredFacets.length;
      const achievedTotal = (outcomeCounts["fully_achieved"] ?? 0) + (outcomeCounts["mostly_achieved"] ?? 0);
      const successRate = scored > 0 ? (achievedTotal / scored) * 100 : 0;
      const frictionRate = scored > 0 ? (frictionSessions / scored) * 100 : 0;

      // Feature adoption across the matching meta sessions.
      const matchingMetaIds = [...metaById.keys()].filter(matches);
      const adoptionDenom = matchingMetaIds.length;
      let taskAgent = 0, mcp = 0, webSearch = 0, webFetch = 0;
      let toolCalls = 0, toolErrors = 0;
      for (const id of matchingMetaIds) {
        const m = metaById.get(id)!;
        if (m.uses_task_agent) taskAgent++;
        if (m.uses_mcp) mcp++;
        if (m.uses_web_search) webSearch++;
        if (m.uses_web_fetch) webFetch++;
        for (const v of Object.values(m.tool_counts ?? {})) toolCalls += v;
        toolErrors += m.tool_errors ?? 0;
      }
      const toolErrorRate = toolCalls > 0 ? (toolErrors / toolCalls) * 100 : 0;
      const adopt = (c: number) => adoptionDenom > 0 ? `${c} (${fmtPct((c / adoptionDenom) * 100)})` : "n/a";

      const OUTCOME_RANK: Record<string, number> = {
        not_achieved: 0, partially_achieved: 1, unclear_from_transcript: 2, mostly_achieved: 3, fully_achieved: 4,
      };
      frictionFeed.sort((a, b) => (b.types.length - a.types.length) || ((OUTCOME_RANK[a.outcome] ?? 5) - (OUTCOME_RANK[b.outcome] ?? 5)));

      const scope = input.project ? `project: ${input.project}` : "all projects";
      const window = cutoff ? `last ${input.days}d` : "all time";
      const text = [
        `Session Quality (${scope}, ${window})`,
        ``,
        `Scored sessions:  ${scored}`,
        `Success rate:     ${fmtPct(successRate)}  (fully + mostly achieved)`,
        `Friction rate:    ${fmtPct(frictionRate)}  (${frictionSessions} of ${scored} sessions)`,
        ``,
        `── Outcomes ──────────────────────────────────────────`,
        ...distroLines(outcomeCounts),
        ``,
        `── Claude Helpfulness ────────────────────────────────`,
        ...distroLines(helpfulnessCounts),
        ``,
        `── Friction Types ────────────────────────────────────`,
        ...distroLines(frictionCounts),
        ``,
        `── User Satisfaction ─────────────────────────────────`,
        ...distroLines(satisfactionCounts),
        ``,
        `── Tool Reliability ──────────────────────────────────`,
        `  Tool calls:     ${fmtTokens(toolCalls)}`,
        `  Tool errors:    ${toolErrors}  (${fmtPct(toolErrorRate)} error rate)`,
        ``,
        `── Feature Adoption (of ${adoptionDenom} sessions) ───────────`,
        `  Sub-agents (Task)   ${adopt(taskAgent)}`,
        `  MCP tools           ${adopt(mcp)}`,
        `  Web search          ${adopt(webSearch)}`,
        `  Web fetch           ${adopt(webFetch)}`,
        ``,
        `── Cost by Outcome ───────────────────────────────────`,
        `  Achieved:      ${formatCost(achievedCount > 0 ? achievedCostSum / achievedCount : 0)} avg  (${achievedCount} sessions)`,
        `  Not achieved:  ${formatCost(notAchievedCount > 0 ? notAchievedCostSum / notAchievedCount : 0)} avg  (${notAchievedCount} sessions)`,
        ``,
        `── What Went Wrong (top ${Math.min(10, frictionFeed.length)}) ─────────────────────`,
        ...(frictionFeed.length === 0
          ? ["  (no friction notes)"]
          : frictionFeed.slice(0, 10).flatMap((fr) => [
              `  • [${fr.outcome.replace(/_/g, " ")}] ${fr.name}${fr.types.length ? ` (${fr.types.map((t) => t.replace(/_/g, " ")).join(", ")})` : ""}`,
              `    ${fr.detail}`,
            ])),
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_compaction_stats ─────────────────────────────────────────────────────

  server.registerTool(
    "get_compaction_stats",
    {
      description:
        "Context-compaction analysis: how often sessions hit auto-compaction, total tokens lost to " +
        "compaction, trigger breakdown, and a cost comparison of compacted vs non-compacted sessions. " +
        "Long sessions that compact tend to cost more — use this to spot them.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
      },
    },
    async (input) => {
      const result = await getResult();
      const projQ = input.project?.toLowerCase();

      let totalCompactions = 0, totalSessionsWithCompaction = 0, totalSessions = 0, totalTokensLost = 0;
      const triggerCounts: Record<string, number> = {};
      let compactedCostSum = 0, compactedCount = 0, nonCompactedCostSum = 0, nonCompactedCount = 0;
      const projRows: Array<{ name: string; compactions: number; sessions: number; tokensLost: number }> = [];

      for (const project of result.projects.values()) {
        if (projQ && !project.projectName.toLowerCase().includes(projQ)) continue;
        let pCompactions = 0, pSessionsWith = 0, pTokensLost = 0;

        for (const session of project.sessions) {
          const events = session.meta.compactEvents;
          totalSessions++;
          if (events.length > 0) {
            pSessionsWith++; totalSessionsWithCompaction++;
            for (const ev of events) {
              const lost = Math.max(0, ev.preTokens - ev.postTokens);
              pTokensLost += lost; totalTokensLost += lost;
              pCompactions++; totalCompactions++;
              triggerCounts[ev.trigger] = (triggerCounts[ev.trigger] ?? 0) + 1;
            }
            compactedCostSum += session.totalCost; compactedCount++;
          } else {
            nonCompactedCostSum += session.totalCost; nonCompactedCount++;
          }
        }
        if (pCompactions > 0) projRows.push({ name: project.projectName, compactions: pCompactions, sessions: pSessionsWith, tokensLost: pTokensLost });
      }

      if (totalSessions === 0) {
        return { content: [{ type: "text", text: "No sessions match the given filters." }] };
      }

      projRows.sort((a, b) => b.compactions - a.compactions);
      const scope = input.project ? `project: ${input.project}` : "all projects";
      const cq = buildCompactionQuality([...result.projects.values()]
        .filter((p) => !projQ || p.projectName.toLowerCase().includes(projQ)).flatMap((p) => p.sessions), 5);
      const cqLine = (label: string, g: typeof cq.all) =>
        `  ${label.padEnd(10)} ${String(g.count).padStart(4)}  lost ${fmtTokens(g.avgTokensLost)}  re-attached ${g.avgReattachedFiles.toFixed(1)} files (${fmtTokens(g.avgReattachedTokens)}) + ${g.avgRefs.toFixed(1)} refs  next-turns ${formatCost(g.avgPostCost)}  rebuild ${formatCost(g.avgRebuildCost)}`;
      const text = [
        `Compaction Stats (${scope})`,
        ``,
        `Total compactions:        ${totalCompactions}`,
        `Sessions with compaction: ${totalSessionsWithCompaction} of ${totalSessions} (${fmtPct(totalSessions > 0 ? (totalSessionsWithCompaction / totalSessions) * 100 : 0)})`,
        `Total tokens lost:        ${fmtTokens(totalTokensLost)}`,
        `Avg lost per compaction:  ${fmtTokens(totalCompactions > 0 ? Math.round(totalTokensLost / totalCompactions) : 0)}`,
        ``,
        `── Triggers ──────────────────────────────────────────`,
        ...distroLines(triggerCounts),
        ``,
        `── Cost: Compacted vs Not ────────────────────────────`,
        `  Compacted:      ${formatCost(compactedCount > 0 ? compactedCostSum / compactedCount : 0)} avg  (${compactedCount} sessions)`,
        `  Not compacted:  ${formatCost(nonCompactedCount > 0 ? nonCompactedCostSum / nonCompactedCount : 0)} avg  (${nonCompactedCount} sessions)`,
        ``,
        `── Quality: idle vs mid-work (avg per compaction) ────`,
        cqLine("idle", cq.idle), cqLine("mid-work", cq.midWork),
        `  (next-turns = first 3 main turns after; rebuild = cache-write cost of the first; refs = path-only re-attachments)`,
        ``,
        `── Top Projects by Compactions ───────────────────────`,
        ...(projRows.length === 0 ? ["  (none)"] : projRows.slice(0, 12).map((p) =>
          `  ${p.name.padEnd(28)} ${String(p.compactions).padStart(4)} compactions  ${p.sessions} sessions  ${fmtTokens(p.tokensLost)} lost`)),
        ``,
        `── Costliest Post-Compaction Windows ─────────────────`,
        ...cq.top.map((r) => `  ${formatCost(r.postCost).padStart(8)}  ${r.timestamp.slice(0, 16).replace("T", " ")}  ${r.idle ? "idle" : "mid-work"}  ${r.projectName}  rebuild ${formatCost(r.rebuildCost)}`),
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_context_limit_stats ──────────────────────────────────────────────────

  server.registerTool(
    "get_context_limit_stats",
    {
      description:
        "Context-limit (window-full) analysis: how often sessions hit the context limit, how often that " +
        "co-occurs with compaction, the CLAUDE.md token cost paid every session, and the sessions that " +
        "hit the limit most. Large CLAUDE.md files shrink usable context — use this to find them.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
      },
    },
    async (input) => {
      const result = await getResult();
      const projQ = input.project?.toLowerCase();

      let totalLimitHits = 0, totalSessions = 0, sessionsWithLimitHit = 0, sessionsWithBoth = 0;
      const projRows: Array<{ name: string; hits: number; sessionsWith: number; claudeMdTokens: number; mdCostPerSession: number }> = [];
      const topSessions: Array<{ title: string; name: string; hits: number; compactions: number; cost: number }> = [];

      for (const project of result.projects.values()) {
        if (projQ && !project.projectName.toLowerCase().includes(projQ)) continue;
        let pHits = 0, pSessionsWith = 0;

        for (const session of project.sessions) {
          const lhc = session.meta.limitHitCount ?? 0;
          const cc = session.meta.compactEvents.length;
          totalSessions++;
          pHits += lhc;
          if (lhc > 0) {
            pSessionsWith++; sessionsWithLimitHit++; totalLimitHits += lhc;
            if (cc > 0) sessionsWithBoth++;
            topSessions.push({
              title: session.meta.aiTitle ?? session.sessionId.slice(0, 8),
              name: project.projectName, hits: lhc, compactions: cc, cost: session.totalCost,
            });
          }
        }
        projRows.push({
          name: project.projectName, hits: pHits, sessionsWith: pSessionsWith,
          claudeMdTokens: project.claudeMd.totalEstimatedTokens,
          mdCostPerSession: project.claudeMd.totalPerSessionCostUsd,
        });
      }

      if (totalSessions === 0) {
        return { content: [{ type: "text", text: "No sessions match the given filters." }] };
      }

      projRows.sort((a, b) => b.hits - a.hits || b.claudeMdTokens - a.claudeMdTokens);
      topSessions.sort((a, b) => b.hits - a.hits || b.cost - a.cost);
      const scope = input.project ? `project: ${input.project}` : "all projects";
      const il = buildInstructionLoadAnalytics([...result.projects.values()].filter((p) => !projQ || p.projectName.toLowerCase().includes(projQ)));
      const fmtCounts = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
      const instrLines: string[] = [
        `── Actual instruction loads (from logs; disk estimate is the fallback) ──`,
        `  Sessions with logged loads: ${il.totals.sessionsWithLoads} of ${il.totals.totalSessions}`,
        `  By kind:    ${fmtCounts(il.totals.byKind)}`,
        `  By scope:   ${fmtCounts(il.totals.byScope)}`,
        `  By trigger: ${fmtCounts(il.totals.byTrigger)}`,
      ];
      for (const p of il.projects.slice(0, 12)) {
        if (!p.hasLogs) {
          instrLines.push(`  ${p.projectName.padEnd(28)} no logged loads; disk estimate ${fmtTokens(p.estimatedTokens)} tok`);
          continue;
        }
        const d = p.deltaTokens ?? 0;
        instrLines.push(
          `  ${p.projectName.padEnd(28)} actual ${fmtTokens(p.avgSessionTokens)} tok/session (CLAUDE.md ${fmtTokens(p.avgSessionClaudeMdTokens)}) vs disk estimate ${fmtTokens(p.estimatedTokens)}  Δ ${d >= 0 ? "+" : "-"}${fmtTokens(Math.abs(d))}${p.deltaPct !== null ? ` (${p.deltaPct >= 0 ? "+" : ""}${p.deltaPct.toFixed(0)}%)` : ""}` +
          (p.avgSessionReinjectedTokens > 0 ? `  [+${fmtTokens(p.avgSessionReinjectedTokens)} re-injected on compaction/resume (CLAUDE.md ${fmtTokens(p.avgSessionClaudeMdReinjectedTokens)})]` : ""));
        for (const f of p.files.slice(0, 5)) {
          instrLines.push(`      ${f.basename} (${f.relDir}) ${f.scope}  ${f.sessions}/${p.totalSessions} sessions  avg ${fmtTokens(f.avgTokens)} tok  nested loads ${f.nestedLoads}`);
        }
      }
      const text = [
        `Context-Limit Stats (${scope})`,
        ``,
        `Total limit hits:            ${totalLimitHits}`,
        `Sessions hitting limit:      ${sessionsWithLimitHit} of ${totalSessions} (${fmtPct(totalSessions > 0 ? (sessionsWithLimitHit / totalSessions) * 100 : 0)})`,
        `  ...also compacted:         ${sessionsWithBoth}`,
        ``,
        `── Projects (by limit hits; CLAUDE.md cost is paid every session) ──`,
        ...projRows.slice(0, 12).map((p) =>
          `  ${p.name.padEnd(28)} ${String(p.hits).padStart(4)} hits  ${p.sessionsWith} sessions  CLAUDE.md ${fmtTokens(p.claudeMdTokens)} tok / ${formatCost(p.mdCostPerSession)}/session`),
        ``,
        `── Top Sessions by Limit Hits ────────────────────────`,
        ...(topSessions.length === 0 ? ["  (none)"] : topSessions.slice(0, 20).map((s) =>
          `  ${String(s.hits).padStart(3)} hits  ${s.compactions} compactions  ${formatCost(s.cost).padStart(8)}  ${s.name} — ${s.title}`)),
        ``,
        ...instrLines,
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_active_sessions ──────────────────────────────────────────────────────

  server.registerTool(
    "get_active_sessions",
    {
      description:
        "List Claude Code sessions that are currently active (read from Claude Code's session registry with pid liveness and busy/idle status; falls back to a JSONL modified-within-threshold heuristic when no registry exists). " +
        "Shows project, AI title, turn count, cost so far, git branch, and how long ago it was last active. " +
        "Use to see what's running right now.",
      inputSchema: {
        threshold_minutes: z.number().optional().default(10).describe("How recently a session must have been modified to count as active (default 10 minutes)."),
      },
    },
    async (input) => {
      const thresholdMs = Math.max(1, input.threshold_minutes ?? 10) * 60 * 1000;
      const live = await getLiveSessionView();
      if (live.length > 0) {
        const now0 = Date.now();
        const ago = (ms: number): string => {
          const s = Math.max(0, Math.floor((now0 - ms) / 1000));
          return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
        };
        const running = live.filter((l) => l.state !== "ended" && l.state !== "stale").length;
        const rows = live.map(({ entry, state, session: s }) => {
          const label = state === "ended" ? "ended/crashed" : state;
          const when = ago(Math.max(entry.updatedAt, s?.lastModifiedMs ?? 0, entry.startedAt));
          if (!s) return `  ${label.padEnd(13)} ${when.padEnd(8)} ${entry.sessionId.slice(0, 8)} (no JSONL log yet)`;
          const turns = s.turns.filter((t) => !t.isSubagent).length;
          const branch = s.meta.gitBranch ? ` [${s.meta.gitBranch}]` : "";
          return `  ${label.padEnd(13)} ${when.padEnd(8)} ${s.projectName}${branch} — ${s.meta.aiTitle ?? s.sessionId.slice(0, 8)}\n    ${turns} turns · ${formatCost(s.totalCost)} · ${fmtTokens(s.totals.input_tokens + s.totals.output_tokens)} tokens`;
        });
        return { content: [{ type: "text", text: [`Live Sessions (session registry): ${running} running, ${live.length - running} ended/crashed`, ``, ...rows].join("\n") }] };
      }
      const sessions = await getActiveSessions(thresholdMs);
      if (sessions.length === 0) {
        return { content: [{ type: "text", text: `No active sessions in the last ${input.threshold_minutes ?? 10} minutes.` }] };
      }

      const now = Date.now();
      const fmtAgo = (ms: number): string => {
        const s = Math.floor((now - ms) / 1000);
        if (s < 60) return `${s}s ago`;
        if (s < 3600) return `${Math.floor(s / 60)}m ago`;
        return `${Math.floor(s / 3600)}h ago`;
      };

      const lines = sessions.map((s) => {
        const turns = s.turns.filter((t) => !t.isSubagent).length;
        const title = s.meta.aiTitle ?? s.sessionId.slice(0, 8);
        const branch = s.meta.gitBranch ? ` [${s.meta.gitBranch}]` : "";
        return `  ${fmtAgo(s.lastModifiedMs).padEnd(8)} ${s.projectName}${branch} — ${title}\n    ${turns} turns · ${formatCost(s.totalCost)} · ${fmtTokens(s.totals.input_tokens + s.totals.output_tokens)} tokens`;
      });

      const text = [
        `Active Sessions (last ${input.threshold_minutes ?? 10} min): ${sessions.length}`,
        ``,
        ...lines,
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── refresh_cache ───────────────────────────────────────────────────────────

  server.registerTool(
    "refresh_cache",
    {
      description: "Re-scan all Claude Code JSONL files and rebuild the analysis cache. Use after new sessions to see updated stats.",
      inputSchema: {},
    },
    async () => {
      cachedResult = null;
      const result = await analyze(true);
      cachedResult = result;
      return {
        content: [{
          type: "text",
          text: `Cache refreshed. Scanned ${result.newFilesScanned} files. Found ${result.summary.sessionCount} sessions across ${result.summary.projectCount} projects.`,
        }],
      };
    }
  );

  // ── get_efficiency_insights ──────────────────────────────────────────────────

  server.registerTool(
    "get_efficiency_insights",
    {
      description:
        "Token/time efficiency insights derived from session turns: cache-miss waste (tokens lost to " +
        "prompt-cache invalidation + $ wasted, by reason), subagent cost share, model switching within " +
        "sessions, turn cadence, hour-of-day/weekday usage, ephemeral cache TTL split, hook overhead, and " +
        "user-typed queued-message count (plus system messages / absorbed mid-turn), context-size distribution and cost, " +
        "cost per prompt, spend by prompt origin and effort level, permission decisions, bash health, API turn duration, thinking-token share, tool reliability, permission denials, and API errors. Use to find where tokens and time leak.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days (default 0 = all time)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;
      const projQ = input.project?.toLowerCase();

      let turns = result.allTurns;
      if (cutoff) turns = turns.filter((t) => t.timestamp.slice(0, 10) >= cutoff);
      if (projQ) turns = turns.filter((t) => t.projectKey.toLowerCase().includes(projQ));

      const sessionIds = new Set(turns.map((t) => t.sessionId));
      const sessions = [...result.sessions.values()].filter((s) => sessionIds.has(s.sessionId));
      if (turns.length === 0) {
        return { content: [{ type: "text", text: "No data found for the given filters." }] };
      }

      const ins = buildEfficiencyInsights(turns, sessions);
      const cm = ins.cacheMiss;
      const sub = ins.subagentShare;
      const hooks = ins.hooks;
      const drops = ins.thinkingDrops;
      const lat = ins.latency;
      const fmtH = (ms: number) => ms >= 3_600_000 ? `${(ms / 3_600_000).toFixed(1)}h` : ms >= 60_000 ? `${(ms / 60_000).toFixed(1)}m` : `${(ms / 1000).toFixed(0)}s`;

      const fmtSec = (s: number) => s >= 60 ? `${(s / 60).toFixed(1)}m` : `${s.toFixed(0)}s`;

      // Hour histogram (compact 24-slot bar by turn count).
      const maxHour = Math.max(1, ...ins.byHour.map((h) => h.turns));
      const hourRows = ins.byHour
        .filter((h) => h.turns > 0)
        .map((h) => `  ${h.label}  ${String(h.turns).padStart(5)}  ${formatCost(h.cost).padStart(9)}  ${"█".repeat(Math.max(1, Math.round((h.turns / maxHour) * 20)))}`);

      const weekdayRows = ins.byWeekday
        .map((w) => `  ${w.label}  ${String(w.turns).padStart(5)} turns  ${formatCost(w.cost).padStart(9)}`);

      const extra: string[] = [];
      const td = ins.turnDuration;
      if (td && td.count > 0) {
        extra.push(
          `── Turn Duration (wall-clock per turn) ───────────────`,
          `  Turns timed: ${td.count}   median: ${fmtSec(td.medianMs / 1000)}   p90: ${fmtSec(td.p90Ms / 1000)}   total: ${(td.totalMs / 3_600_000).toFixed(1)}h`,
          ``
        );
      }
      const th = ins.thinking;
      if (th && th.thinkingTokens > 0) {
        extra.push(
          `── Thinking Tokens ───────────────────────────────────`,
          `  Thinking: ${fmtTokens(th.thinkingTokens)} of ${fmtTokens(th.outputTokens)} output tokens  (${fmtPct(th.share * 100)})   est. cost: ${formatCost(th.estimatedCost)}`,
          ``
        );
      }
      if (ins.toolReliability && ins.toolReliability.length > 0) {
        extra.push(
          `── Tool Reliability ──────────────────────────────────`,
          `  Overall error rate: ${fmtPct(ins.toolErrorRate)}`,
          ...[...ins.toolReliability].sort((a, b) => b.calls - a.calls).slice(0, 8)
            .map((r) => `    ${r.tool.slice(0, 30).padEnd(30)} ${String(r.errors).padStart(5)} errors / ${String(r.calls).padStart(6)} calls  (${fmtPct(r.errorRate)})`),
          ``
        );
      }
      if (ins.permissionDenials && ins.permissionDenials.length > 0) {
        extra.push(
          `── Permission Denials ────────────────────────────────`,
          ...ins.permissionDenials.map((d) => `  ${d.kind.replace(/_/g, " ").padEnd(24)} ${d.count}`),
          ``
        );
      }
      if (ins.apiErrors > 0) {
        extra.push(`── API Errors ────────────────────────────────────────`, `  Total: ${ins.apiErrors}`, ``);
      }

      const ctx = ins.context;
      if (ctx && ctx.maxTokens > 0) {
        extra.push(
          `── Context Size ──────────────────────────────────────`,
          `  Median: ${fmtTokens(ctx.medianTokens)}   p90: ${fmtTokens(ctx.p90Tokens)}   max: ${fmtTokens(ctx.maxTokens)}`,
          `  Cache-read cost: ${formatCost(ctx.cacheReadCost)}  (${fmtPct(ctx.cacheReadCostShare * 100)} of spend)`,
          ...ctx.buckets.filter((b) => b.turns > 0)
            .map((b) => `    ${b.label.padEnd(14)} ${String(b.turns).padStart(6)} turns  ${formatCost(b.cost).padStart(9)}  avg ${formatCost(b.avgCostPerTurn)}/turn`),
          ...(ctx.topSessions.length > 0
            ? [`  Top sessions by peak context:`, ...ctx.topSessions.slice(0, 3)
                .map((t) => `    ${t.sessionId.slice(0, 8)}  ${t.projectName.slice(0, 24).padEnd(24)} peak ${fmtTokens(t.peakTokens)}  ${t.turns} turns  ${formatCost(t.cost)}`)]
            : []),
          ``
        );
      }
      const pr = ins.prompts;
      if (pr && pr.count > 0) {
        extra.push(
          `── Cost per Prompt ───────────────────────────────────`,
          `  Prompts: ${pr.count}   cost median: ${formatCost(pr.medianCost)}   p90: ${formatCost(pr.p90Cost)}   max: ${formatCost(pr.maxCost)}`,
          `  API turns per prompt: median ${pr.medianApiTurns}  p90 ${pr.p90ApiTurns}   tool calls per prompt: median ${pr.medianToolCalls}  p90 ${pr.p90ToolCalls}`,
          ...(pr.unattributedTurns > 0 ? [`  Unattributed: ${pr.unattributedTurns} turns (${formatCost(pr.unattributedCost)}) not tied to a prompt`] : []),
          ``
        );
      }
      if (ins.byOrigin && ins.byOrigin.length > 0) {
        extra.push(
          `── Spend by Origin ───────────────────────────────────`,
          ...ins.byOrigin.map((o) => `  ${o.origin.padEnd(18)} ${String(o.prompts).padStart(6)} prompts  ${String(o.turns).padStart(6)} turns  ${formatCost(o.cost).padStart(9)}  ${fmtPct(o.costShare * 100)}`),
          `  (human = typed by user, peer = message from another agent/session, task_notification = background task finished, scheduled = cron/scheduled task)`,
          ``
        );
      }
      if (ins.byEffort && ins.byEffort.length > 0) {
        extra.push(
          `── Spend by Effort Level ─────────────────────────────`,
          ...ins.byEffort.map((e) => `  ${e.effort.padEnd(12)} ${String(e.turns).padStart(6)} turns  ${formatCost(e.cost).padStart(9)}  ${fmtTokens(e.outputTokens)} output  ${fmtPct(e.costShare * 100)}`),
          ``
        );
      }
      const pm = ins.permissions;
      if (pm && pm.total > 0) {
        extra.push(
          `── Permissions ───────────────────────────────────────`,
          `  Decisions: ${pm.total}   auto-approved: ${pm.autoApproved}   manually approved: ${pm.manualApproved} (${fmtPct(pm.manualRate)})   rejected: ${pm.rejected}`,
          ``
        );
      }
      const pmodes = ins.permissionModes;
      if (pmodes && pmodes.rows.length > 0) {
        extra.push(
          `── Spend by Permission Mode ──────────────────────────`,
          ...pmodes.rows.map((r) => `  ${r.mode.padEnd(18)} ${String(r.turns).padStart(6)} turns  ${formatCost(r.cost).padStart(9)}  ${fmtPct(r.costShare * 100)}  ${r.sessions} sessions  ${(r.activeMs / 3600000).toFixed(1)}h active`),
          `  Mode changes: ${pmodes.totalChanges} across ${pmodes.sessionsWithChanges} sessions   command_permissions events: ${pmodes.commandPermissionEvents}`,
          ``
        );
      }
      const bh = ins.bashHealth;
      if (bh && bh.calls > 0) {
        extra.push(
          `── Bash Health ───────────────────────────────────────`,
          `  Calls: ${bh.calls}   timeouts: ${bh.timeouts} (${fmtPct(bh.timeoutRate)})   outputs too large to keep inline: ${bh.largeOutputs}`,
          ``
        );
      }

      const scope = input.project ? `project: ${input.project}` : "all projects";
      const window = cutoff ? `last ${input.days}d` : "all time";
      const text = [
        `Efficiency Insights (${scope}, ${window})`,
        ``,
        `── Cache-Miss Waste ──────────────────────────────────`,
        `  Tokens missed:    ${fmtTokens(cm.totalMissTokens)}  (${cm.turnsAffected} turns)`,
        `  Est. $ wasted:    ${formatCost(cm.estWastedCost)}  (re-billed at cache-write vs cache-read)`,
        ...(cm.byReason.length === 0
          ? ["  (no cache-miss diagnostics recorded)"]
          : cm.byReason.map((r) => `    ${r.reason.replace(/_/g, " ").padEnd(22)} ${fmtTokens(r.tokens).padStart(8)}  ${formatCost(r.estCost)}`)),
        ``,
        `── Thinking drops & cache rebuilds ───────────────────`,
        ...(drops.events === 0
          ? ["  (no thinking drops recorded)"]
          : [
              `  Events:           ${drops.events}  (${drops.sessionsAffected} sessions, ${drops.blocksDropped} thinking blocks dropped)`,
              `  Rebuild tokens:   ${fmtTokens(drops.cacheWriteTokens)}  (cache-write on the affected requests)`,
              `  Est. $ wasted:    ${formatCost(drops.estWasteCost)}  (cache-write vs cache-read rate)`,
              `  By change kind:`,
              ...drops.byChangeKind.map((k) => `    ${k.kind.padEnd(26)} ${String(k.events).padStart(4)}  ${fmtTokens(k.cacheWriteTokens).padStart(8)}  ${formatCost(k.estWasteCost)}`),
              `  Top sessions:`,
              ...drops.topSessions.slice(0, 5).map((s) => `    ${s.sessionId.slice(0, 8)}  ${s.projectName.slice(0, 24).padEnd(24)} ${String(s.events).padStart(4)}  ${formatCost(s.estWasteCost)}`),
            ]),
        ``,
        `── Latency breakdown (where time goes) ───────────────`,
        ...(lat.turnWallMs === 0 && lat.main.thinkingMs === 0 && lat.main.toolExecMs === 0 && lat.subagent.toolExecMs === 0
          ? ["  (no latency data recorded)"]
          : [
              `  Main-thread turn wall time: ${fmtH(lat.turnWallMs)}  (sum of per-prompt durations over ${lat.coveredSessions} sessions with turn_duration records; shares below are of this)`,
              ...(lat.uncoveredSessions > 0 ? [`  ${lat.uncoveredSessions} sessions without turn_duration records excluded from shares`] : []),
              `  Thinking:         ${fmtH(lat.main.thinkingMs)}  ${fmtPct(lat.shares.thinking)}`,
              `  Tool-input stream:${fmtH(lat.main.toolInputStreamMs).padStart(8)}  ${fmtPct(lat.shares.toolInputStream)}  (model writing tool arguments)`,
              `  Tool execution:   ${fmtH(lat.main.toolExecWallMs)}  ${fmtPct(lat.shares.toolExec)}  (wall clock, parallel calls counted once; summed per call ${fmtH(lat.main.toolExecMs)}; ${lat.main.toolExecCount} calls, ${lat.main.toolExecIgnored} ignored as negative or >30m; includes permission / question waits)`,
              `  Subagent time (runs in parallel, not in shares): thinking ${fmtH(lat.subagent.thinkingMs)}, tool exec ${fmtH(lat.subagent.toolExecWallMs)} (${lat.subagent.toolExecCount} calls)`,
              ...(lat.reported.sessions > 0
                ? [`  Claude Code reported (${lat.reported.sessions} sessions): API ${fmtH(lat.reported.apiMs)}, tools ${fmtH(lat.reported.toolMs)}, wall ${fmtH(lat.reported.wallMs)}`]
                : []),
              `  Shares overlap only approximately: thinking and streaming happen inside API time.`,
              `  Slowest tools (summed per call across main + subagents; parallel calls overlap):`,
              ...lat.byTool.slice(0, 8).map((t) => `    ${t.tool.slice(0, 28).padEnd(28)} ${String(t.count).padStart(6)} calls  total ${fmtH(t.totalMs).padStart(7)}  avg ${fmtSec(t.avgMs / 1000).padStart(6)}  max ${fmtSec(t.maxMs / 1000)}`),
              `  Top sessions by wall time:`,
              ...lat.topSessions.slice(0, 5).map((s) => `    ${s.sessionId.slice(0, 8)}  ${s.projectName.slice(0, 24).padEnd(24)} wall ${fmtH(s.turnWallMs)}  think ${fmtH(s.thinkingMs)}  tools ${fmtH(s.toolExecWallMs)}  subagent tools ${fmtH(s.subagentToolExecMs)}`),
            ]),
        ``,
        `── Subagent Cost Share ───────────────────────────────`,
        `  Main thread:      ${formatCost(sub.mainCost)}  (${fmtTokens(sub.mainTokens)} tokens)`,
        `  Subagents:        ${formatCost(sub.subagentCost)}  (${fmtTokens(sub.subagentTokens)} tokens)  ${fmtPct(sub.subagentCostPct)} of spend`,
        ``,
        `── Model Switching ───────────────────────────────────`,
        `  Sessions w/ >1 model:  ${ins.modelSwitching.sessionsWithMultipleModels} of ${ins.modelSwitching.totalSessions}  (${fmtPct(ins.modelSwitching.multiModelPct)})`,
        `  Total switch events:   ${ins.modelSwitching.switchEvents}`,
        ``,
        `── Turn Cadence (gap between consecutive turns) ───────`,
        `  Median:  ${fmtSec(ins.cadence.medianGapSec)}   p90: ${fmtSec(ins.cadence.p90GapSec)}   (${ins.cadence.sampleCount} gaps, breaks >30m excluded)`,
        ``,
        `── Ephemeral Cache TTL ───────────────────────────────`,
        `  5-min bucket:  ${fmtTokens(ins.ephemeral.total5mTokens)}  (${fmtPct(ins.ephemeral.pct5m)})`,
        `  1-hour bucket: ${fmtTokens(ins.ephemeral.total1hTokens)}`,
        ``,
        `── Hook Overhead ─────────────────────────────────────`,
        `  Invocations:  ${hooks.totalInvocations}   errors: ${hooks.totalErrors} (${fmtPct(hooks.errorRate)})   total time: ${(hooks.totalDurationMs / 1000).toFixed(1)}s   avg: ${hooks.avgDurationMs.toFixed(0)}ms`,
        ``,
        `── Queued Messages (user-typed, impatience) ──────────`,
        `  User-typed queued: ${ins.queue.totalQueued}   across ${ins.queue.sessionsWithQueue} sessions`,
        `  System messages queued: ${ins.queue.systemMessages}   absorbed mid-turn: ${ins.queue.absorbedMidTurn}`,
        ``,
        ...extra,
        `── Usage by Weekday ──────────────────────────────────`,
        ...weekdayRows,
        ``,
        `── Usage by Hour (UTC) ───────────────────────────────`,
        ...(hourRows.length === 0 ? ["  (none)"] : hourRows),
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_cost_reconciliation ──────────────────────────────────────────────────

  server.registerTool(
    "get_cost_reconciliation",
    {
      description:
        "Compare this analyzer's token-priced cost against Claude Code's own self-reported session cost " +
        "(cost-state records). Shows global and per-model drift, sessions drifting beyond a threshold, and " +
        "cost of turns not yet covered by a report (sessions still running). Use to validate pricing accuracy.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session last activity (default 0 = all time)."),
        threshold: z.number().optional().default(5).describe("Drift threshold in percent for flagging sessions (default 5)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;
      const sessions = [...result.sessions.values()].filter((s) =>
        (!cutoff || s.lastTimestamp.slice(0, 10) >= cutoff) &&
        (!input.project || s.projectKey.toLowerCase().includes(input.project.toLowerCase()))
      );
      const rec = buildCostReconciliation(sessions, { driftThresholdPct: input.threshold ?? 5 });
      if (rec.sessionsCompared === 0) {
        return { content: [{ type: "text", text:
          `No sessions with Claude Code cost reports (cost-state records) in scope. ` +
          `${rec.sessionsWithoutReport} session(s) lack them — older Claude Code versions do not write them.` }] };
      }
      const sp = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
      const modelRows = rec.byModel.map((m) =>
        `  ${m.model.padEnd(28)} computed ${formatCost(m.computedCost).padStart(10)}  reported ${formatCost(m.reportedCost).padStart(10)}  ${sp(m.deltaPct)}`);
      const driftRows = rec.driftingSessions.slice(0, 15).map((s) =>
        `  ${s.sessionId.slice(0, 8)}  ${(s.title ?? "(untitled)").slice(0, 40).padEnd(40)}  ${s.projectName.padEnd(20)} computed ${formatCost(s.computedCost)}  reported ${formatCost(s.reportedCost)}  ${sp(s.deltaPct)}${s.unknownModelCost ? "  [fallback pricing]" : ""}`);
      const text = [
        `Cost Reconciliation — computed vs Claude Code reported`,
        ``,
        `Sessions compared:  ${rec.sessionsCompared}  (${rec.sessionsWithoutReport} without a report, excluded)`,
        `Computed cost:      ${formatCost(rec.computedCost)}`,
        `Reported cost:      ${formatCost(rec.reportedCost)}`,
        `Drift:              ${formatCost(rec.delta)} (${sp(rec.deltaPct)})  — positive = analyzer over-counts`,
        `Unreported tail:    ${formatCost(rec.unreportedTailCost)}  (turns no cost-state flush covers: still-running, crashed, or exited-without-flush processes; excluded)`,
        ``,
        `By model:`,
        ...modelRows,
        ``,
        `Sessions drifting more than ${rec.driftThresholdPct}%: ${rec.driftingSessions.length}`,
        ...(driftRows.length ? driftRows : ["  (none)"]),
        ``,
        ...(rec.sessionsWithUnknownModelCost ? [
          `${rec.sessionsWithUnknownModelCost} session(s) marked [fallback pricing]: Claude Code flagged hasUnknownModelCost — its`,
          `version had no price for a model (e.g. 2.1.319 priced claude-fable-5-2 at Opus 5.5 rates), so reported cost is low there.`,
          ``,
        ] : []),
        `Note: reported cost includes requests that never appear in the transcript (titles, classifiers,`,
        `side queries), so the reported uncached input and Haiku spend run higher than computed.`,
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_subagent_analytics ───────────────────────────────────────────────────

  server.registerTool(
    "get_subagent_analytics",
    {
      description:
        "Subagent analytics from agent-<id>.meta.json: cost by agent type, requested model vs the model actually used, " +
        "model mismatches, agents without a finished flag, request shape, and the most expensive agents.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by agent last activity (default 0 = all time)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const a = buildSubagentAnalytics(result.subagents ?? [], { days: input.days, project: input.project });
      if (a.total === 0) return { content: [{ type: "text", text: "No subagents found in scope." }] };
      const typeRows = a.byAgentType.map((t) =>
        `  ${t.agentType.slice(0, 32).padEnd(32)} ${String(t.count).padStart(5)} agents  ${formatCost(t.cost).padStart(10)}  avg ${formatCost(t.avgCost)}`);
      const modelRows = a.byRequestedModel.map((m) => {
        const mix = Object.entries(m.actualModels).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} x${v}`).join(", ") || "(no turns)";
        return `  ${m.requestedModel.padEnd(18)} ${String(m.count).padStart(5)} agents  ${formatCost(m.cost).padStart(10)}  ran on: ${mix}`;
      });
      const top = a.topAgents.map((s) =>
        `  ${s.sessionId.slice(0, 8)}  ${(s.description ?? "(no description)").slice(0, 50).padEnd(50)}  ${s.agentType.slice(0, 20).padEnd(20)} ${(s.requestedModel ?? "-").padEnd(8)} ${formatCost(s.cost)}`);
      const kv = (o: Record<string, number>) => Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(", ") || "(none)";
      const text = [
        `Subagent Analytics${input.project ? ` (project: ${input.project})` : ""}${input.days ? ` (last ${input.days}d)` : ""}`,
        ``,
        `Subagents:  ${a.total}`,
        `Total cost: ${formatCost(a.totalCost)}`,
        ``,
        `By agent type:`,
        ...typeRows,
        ``,
        `Requested model -> model actually used:`,
        ...modelRows,
        ``,
        `Model mismatches (requested model not among models used): ${a.mismatches.count}  ${formatCost(a.mismatches.cost)}`,
        `No finished flag (unknown: older version or never finished): ${a.noFinishedFlag.count}  ${formatCost(a.noFinishedFlag.cost)}`,
        `Request shape: ${kv(a.byShape)}`,
        `pickedEffortModel: ${kv(a.pickedEffortModel)}`,
        ``,
        `Top agents by cost:`,
        ...top,
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_skill_analytics ──────────────────────────────────────────────────────

  server.registerTool(
    "get_skill_analytics",
    {
      description:
        "Skill and plugin ROI: which skills are invoked (Skill tool calls and slash-command attachments), how much the " +
        "prompts that used them cost, per-plugin rollup, how many tokens the skill listing itself adds to every session " +
        "(estimated cost), and listed skills that were never invoked.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session last activity (default 0 = all time)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const a = buildSkillAnalytics(result.sessions.values(), { days: input.days, project: input.project });
      if (a.sessionsInScope === 0) return { content: [{ type: "text", text: "No sessions found in scope." }] };
      const skillRows = a.skills.slice(0, 20).map((r) =>
        `  ${r.skill.slice(0, 44).padEnd(44)} ${String(r.invocations).padStart(5)} calls  ${String(r.sessions).padStart(4)} sess  ${formatCost(r.cost).padStart(10)}  ${formatCost(r.avgCostPerInvocation)}/call`);
      const pluginRows = a.plugins.map((p) =>
        `  ${p.plugin.slice(0, 28).padEnd(28)} ${String(p.invocations).padStart(5)} calls  ${p.skillsInvoked}/${p.skillsListed} skills used  ${formatCost(p.cost).padStart(10)}  listing ~${fmtTokens(p.estListingTokens)} tok`);
      const l = a.listing;
      const unused = a.neverInvoked.slice(0, 15).map((u) => `  ${u.skill.slice(0, 50).padEnd(50)} listed in ${u.listedSessions} sessions`);
      const text = [
        `Skill & Plugin ROI${input.project ? ` (project: ${input.project})` : ""}${input.days ? ` (last ${input.days}d)` : ""}`,
        ``,
        `Sessions:     ${a.sessionsInScope} (${a.sessionsWithInvocations} invoked a skill)`,
        `Invocations:  ${a.totalInvocations}`,
        ``,
        `Top skills by invocations (cost = prompts that invoked it; overlaps across skills):`,
        ...(skillRows.length ? skillRows : ["  (none)"]),
        ``,
        `By plugin:`,
        ...(pluginRows.length ? pluginRows : ["  (none)"]),
        ``,
        `Skill listing overhead (${l.sessionsWithListing} sessions with a listing):`,
        `  Avg listing size:   ~${fmtTokens(Math.round(l.avgListingTokens))} tokens (${l.avgSkillsListed.toFixed(0)} skills, ~${l.avgTokensPerSkill.toFixed(0)} tokens each)`,
        `  Listings/session:   ${l.avgListingsPerSession.toFixed(1)} (initial + deltas, incl. subagents)`,
        `  Est. cost:          ${formatCost(l.estCost)} total, ${formatCost(l.avgEstCostPerSession)}/session`,
        `  (estimate: listing tokens x (cache-write once + cache-read on each later turn), at the session's main model)`,
        ``,
        `Listed but never invoked (${a.neverInvoked.length}):`,
        ...(unused.length ? unused : ["  (none)"]),
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_context_tax ──────────────────────────────────────────────────────────

  server.registerTool(
    "get_context_tax",
    {
      description:
        "Context tax: tokens Claude Code injects besides your prompt (plugin/settings hooks per event, tool listings, MCP server " +
        "instructions, agent listing, skill listing, CLAUDE.md/memory) and their estimated cost (cache-write once + cache-read on " +
        "each later turn). Shows per-source and per-session overhead, tokens and dollars per prompt. Answers which plugin, hook or MCP server costs most.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session last activity (default 0 = all time)."),
        limit: z.number().optional().default(15).describe("Rows per table (default 15)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const a = buildContextTax(clipSessions(result.sessions.values(), { days: input.days, project: input.project }));
      if (a.sessionsInScope === 0) return { content: [{ type: "text", text: "No sessions found in scope." }] };
      const n = input.limit ?? 15;
      const srcRows = a.sources.slice(0, n).map((r) =>
        `  ${`${r.kind}: ${r.name}${r.event ? ` (${r.event})` : ""}`.slice(0, 52).padEnd(52)} ${String(r.injections).padStart(6)} inj  ${fmtTokens(Math.round(r.tokens)).padStart(7)} tok  ${formatCost(r.cost).padStart(10)}  ${(r.share * 100).toFixed(1).padStart(5)}%`);
      const kindRows = a.byKind.map((k) => `  ${k.kind.padEnd(14)} ${fmtTokens(Math.round(k.tokens)).padStart(7)} tok  ${formatCost(k.cost).padStart(10)}  ${(k.share * 100).toFixed(1).padStart(5)}%`);
      const sessRows = a.sessions.slice(0, n).map((r) =>
        `  ${r.sessionId.slice(0, 8)} ${(r.title ?? r.projectName).slice(0, 36).padEnd(36)} ${String(r.prompts).padStart(4)} prompts  ${formatCost(r.cost).padStart(10)} (${(r.share * 100).toFixed(1)}% of session)  top: ${r.topSource ?? "n/a"}`);
      const text = [
        `Context tax${input.project ? ` (project: ${input.project})` : ""}${input.days ? ` (last ${input.days}d)` : ""}`,
        ``,
        `Sessions:        ${a.sessionsInScope} (${a.sessionsWithTax} with injected context)`,
        `Total tax:       ${formatCost(a.totalCost)} = ${(a.share * 100).toFixed(1)}% of ${formatCost(a.spend)} spend`,
        `Tokens injected: ${fmtTokens(Math.round(a.totalTokens))} (~${fmtTokens(Math.round(a.tokensPerPrompt))} per prompt, ${formatCost(a.costPerPrompt)} per prompt, ${a.prompts} prompts)`,
        ``,
        `By kind:`,
        ...(kindRows.length ? kindRows : ["  (none)"]),
        ``,
        `Top sources:`,
        ...(srcRows.length ? srcRows : ["  (none)"]),
        ``,
        `Top sessions:`,
        ...(sessRows.length ? sessRows : ["  (none)"]),
        ``,
        `(estimate: each injection = cache-write at injection + cache-read on every later turn of its thread; one-time sources occur once, UserPromptSubmit hooks every prompt)`,
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_artifact_analytics ───────────────────────────────────────────────────

  server.registerTool(
    "get_artifact_analytics",
    {
      description:
        "Artifact tracking: published pages/docs Claude created or edited via artifact tools (publish/edit/create calls and " +
        "frame-links) -- sessions that touched each, versions published, and the cost of the prompts that produced them.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session last activity (default 0 = all time)."),
        limit: z.number().optional().default(20).describe("Max artifacts to list (default 20)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const a = buildArtifactAnalytics(result.sessions.values(), { days: input.days, project: input.project, limit: input.limit });
      if (a.sessionsInScope === 0) return { content: [{ type: "text", text: "No sessions found in scope." }] };
      const rows = a.artifacts.map((r) => {
        const acts = Object.entries(r.actions).map(([k, v]) => `${k}:${v}`).join(" ");
        return `  ${(r.title ?? r.slug).slice(0, 40).padEnd(40)} ${String(r.versions).padStart(4)} ver  ${String(r.sessions).padStart(3)} sess  ${formatCost(r.cost).padStart(10)}  ${formatCost(r.costPerVersion)}/ver  [${acts}]${r.promptsTruncated ? "  *" : ""}`;
      });
      const text = [
        `Artifact Tracking${input.project ? ` (project: ${input.project})` : ""}${input.days ? ` (last ${input.days}d)` : ""}`,
        ``,
        `Sessions:   ${a.sessionsInScope} (${a.sessionsWithArtifacts} touched an artifact)`,
        `Artifacts:  ${a.totalArtifacts}, ${a.totalVersions} versions`,
        `Prompts:    ${a.totalPrompts} producing prompts, ${formatCost(a.totalCost)} total (de-duplicated)`,
        ``,
        `Artifacts by producing-prompt cost (per-artifact costs overlap when a prompt touched several):`,
        ...(rows.length ? rows : ["  (none)"]),
        ...(a.anyPromptsTruncated ? [``, `* prompt list hit the per-artifact cap: cost may be understated.`] : []),
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_background_tasks ─────────────────────────────────────────────────────

  server.registerTool(
    "get_background_tasks",
    {
      description:
        "Background work: background shell/agent tasks (status, success rate, duration median/p90), scheduled/cron task fires, " +
        "jobs from ~/.claude/jobs, and the cost of prompts triggered by task notifications and scheduled fires.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session last activity (default 0 = all time)."),
        limit: z.number().optional().default(20).describe("Max recent tasks to list (default 20)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const b = buildBackgroundAnalytics(result.sessions.values(), { days: input.days, project: input.project, limit: input.limit });
      if (b.sessionsInScope === 0) return { content: [{ type: "text", text: "No sessions found in scope." }] };
      const dur = (ms: number) => (ms >= 60000 ? `${(ms / 60000).toFixed(1)}m` : `${(ms / 1000).toFixed(1)}s`);
      const kindRows = b.byKind.map((k) => `  ${k.kind.padEnd(10)} ${String(k.count).padStart(4)} tasks  ${k.completed} ok / ${k.failed} failed / ${k.running} running  median ${dur(k.medianMs)}  p90 ${dur(k.p90Ms)}`);
      const jobRows = b.jobs.slice(0, 15).map((j) => `  ${j.name.slice(0, 30).padEnd(30)} ${String(j.fires).padStart(4)} fires  ${formatCost(j.cost).padStart(10)}  ${j.schedule ?? "-"}${j.state ? `  [${j.state}${j.enabled === false ? ", disabled" : ""}]` : ""}${j.inJobsDir ? "" : "  (log only)"}`);
      const taskRows = b.tasks.map((t) => `  ${t.kind.padEnd(8)} ${t.status.padEnd(10)} ${t.durationMs != null ? dur(t.durationMs).padStart(8) : "       -"}  ${t.projectName}  ${t.startTs ?? ""}`);
      const text = [
        `Background Tasks & Scheduling${input.project ? ` (project: ${input.project})` : ""}${input.days ? ` (last ${input.days}d)` : ""}`,
        ``,
        `Sessions:   ${b.sessionsInScope} (${b.sessionsWithTasks} ran background tasks)`,
        `Tasks:      ${b.totalTasks}${b.successRate != null ? `, success rate ${(b.successRate * 100).toFixed(0)}%` : ""}${b.duration.count ? `, duration median ${dur(b.duration.medianMs)} / p90 ${dur(b.duration.p90Ms)}` : ""}`,
        `Task-notification prompts: ${b.taskNotificationPrompts.prompts}, ${formatCost(b.taskNotificationPrompts.cost)} (${formatCost(b.taskNotificationPrompts.avgCostPerPrompt)} avg)`,
        `Scheduled prompts:         ${b.scheduledPrompts.prompts}, ${formatCost(b.scheduledPrompts.cost)} (${formatCost(b.scheduledPrompts.avgCostPerPrompt)} avg); ${b.totalFires} fires logged`,
        ``,
        `By kind:`,
        ...(kindRows.length ? kindRows : ["  (none)"]),
        ``,
        `Jobs / scheduled tasks:`,
        ...(jobRows.length ? jobRows : ["  (none)"]),
        ``,
        `Recent tasks:`,
        ...(taskRows.length ? taskRows : ["  (none)"]),
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_memory_overview ──────────────────────────────────────────────────────

  server.registerTool(
    "get_memory_overview",
    {
      description:
        "Claude Code auto-memory per project (~/.claude/projects/<key>/memory/): memory counts by type, " +
        "token size, index (MEMORY.md) tokens loaded every session, and link health — dead [[links]], memories " +
        "missing from the index, broken index entries. Pass a project to list its memories.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring. Omit for a summary across all projects."),
      },
    },
    async (input) => {
      const root = resolveClaudeProjectsDir();
      if (!root) return { content: [{ type: "text", text: "Claude projects directory not found." }] };
      let keys: string[] = [];
      try { keys = readdirSync(root); } catch { /* unreadable */ }
      if (input.project) keys = keys.filter((k) => k.toLowerCase().includes(input.project!.toLowerCase()));
      const reports = keys
        .map((key) => ({ key, r: readProjectMemory(join(root, key)) }))
        .filter(({ r }) => r.exists && r.memories.length > 0);
      if (reports.length === 0) {
        return { content: [{ type: "text", text: input.project ? `No memories found for project matching '${input.project}'.` : "No project has saved memories yet." }] };
      }

      const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
      const lines: string[] = [`Auto Memory${input.project ? ` (project: ${input.project})` : ""}`, ""];
      for (const { key, r } of reports) {
        const indexTokens = r.indexes.reduce((a, i) => a + i.estimatedTokens, 0);
        const types = Object.entries(r.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(", ");
        const issues = [
          r.issues.deadLinks.length && plural(r.issues.deadLinks.length, "dead link"),
          r.issues.orphans.length && `${r.issues.orphans.length} not indexed`,
          r.issues.brokenIndexEntries.length && plural(r.issues.brokenIndexEntries.length, "broken index entry"),
        ].filter(Boolean).join(", ") || "none";
        lines.push(
          `${getProjectName(key)} — ${plural(r.memories.length, "memory")} (${types})`,
          `  ~${fmtTokens(r.totalTokens)} tokens total · index ~${fmtTokens(indexTokens)} tokens loaded per session · issues: ${issues}`,
        );
        if (input.project) {
          lines.push("");
          for (const m of [...r.memories].sort((a, b) => b.modified.localeCompare(a.modified))) {
            lines.push(`  [${m.type ?? "untyped"}] ${m.name}${m.inIndex ? "" : " (not indexed)"} — ${m.modified.slice(0, 10)}`);
            if (m.description) lines.push(`      ${m.description}`);
          }
          for (const d of r.issues.deadLinks) lines.push(`  dead link: ${d.from} → [[${d.target}]]`);
          for (const b of r.issues.brokenIndexEntries) lines.push(`  broken index entry: ${b.index} → ${b.target}`);
        }
        lines.push("");
      }
      return { content: [{ type: "text", text: lines.join("\n").trimEnd() }] };
    }
  );

  // ── get_productivity_roi ──────────────────────────────────────────────────────

  server.registerTool(
    "get_productivity_roi",
    {
      description:
        "Return-on-investment view: dollars spent per git commit, per file modified, per 100 lines " +
        "changed, lines changed per dollar, and cost per active minute — plus tool-call reliability and " +
        "which goal categories (debugging, feature design, etc.) burn the most spend. Joins facet/session-meta " +
        "files with parsed cost. Reframes spend as value delivered.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session start time (default 0 = all time)."),
      },
    },
    async (input) => {
      const facets = readUsageDataDir<FacetFile>("facets");
      const metas = readUsageDataDir<MetaFile>("session-meta");
      if (metas.length === 0) {
        return { content: [{ type: "text", text: "No session-meta data found in ~/.claude/usage-data/. Claude Code writes these files automatically over time." }] };
      }

      const facetById = new Map<string, FacetFile>();
      for (const f of facets) if (f.session_id) facetById.set(f.session_id, f);
      const metaById = new Map<string, MetaFile>();
      for (const m of metas) if (m.session_id) metaById.set(m.session_id, m);

      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;
      const projQ = input.project?.toLowerCase();
      const result = await getResult();

      const matches = (sid: string): boolean => {
        const m = metaById.get(sid);
        if (cutoff) {
          const start = m?.start_time?.slice(0, 10);
          if (!start || start < cutoff) return false;
        }
        if (projQ) {
          const rec = result.sessions.get(sid);
          const name = (rec?.projectName ?? m?.project_path ?? "").toLowerCase();
          if (!name.includes(projQ)) return false;
        }
        return true;
      };

      let cost = 0, commits = 0, pushes = 0, files = 0, linesAdded = 0, linesRemoved = 0;
      let duration = 0, sessions = 0, toolCalls = 0, toolErrors = 0;
      const goalCost: Record<string, number> = {};

      for (const id of metaById.keys()) {
        if (!matches(id)) continue;
        const m = metaById.get(id)!;
        const f = facetById.get(id);
        const c = result.sessions.get(id)?.totalCost ?? 0;
        sessions++;
        cost += c;
        commits += m.git_commits ?? 0;
        pushes += m.git_pushes ?? 0;
        files += m.files_modified ?? 0;
        linesAdded += m.lines_added ?? 0;
        linesRemoved += m.lines_removed ?? 0;
        duration += m.duration_minutes ?? 0;
        for (const v of Object.values(m.tool_counts ?? {})) toolCalls += v;
        toolErrors += m.tool_errors ?? 0;

        const goalTotal = Object.values(f?.goal_categories ?? {}).reduce((s, v) => s + v, 0);
        if (goalTotal > 0 && c > 0) {
          for (const [k, v] of Object.entries(f!.goal_categories!)) {
            goalCost[k] = (goalCost[k] ?? 0) + c * (v / goalTotal);
          }
        }
      }

      if (sessions === 0) {
        return { content: [{ type: "text", text: "No sessions match the given filters." }] };
      }

      const linesChanged = linesAdded + linesRemoved;
      const per = (denom: number) => denom > 0 ? formatCost(cost / denom) : "n/a";
      const toolErrorRate = toolCalls > 0 ? (toolErrors / toolCalls) * 100 : 0;

      const goalRows = Object.entries(goalCost)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([k, v]) => `  ${k.replace(/_/g, " ").padEnd(28)} ${formatCost(v).padStart(10)}  ${fmtPct(cost > 0 ? (v / cost) * 100 : 0)}`);

      const scope = input.project ? `project: ${input.project}` : "all projects";
      const window = cutoff ? `last ${input.days}d` : "all time";
      const text = [
        `Productivity ROI (${scope}, ${window})`,
        ``,
        `Sessions (with meta): ${sessions}`,
        `Total cost:           ${formatCost(cost)}`,
        ``,
        `── Cost per unit of work ─────────────────────────────`,
        `  Per commit:        ${per(commits)}   (${commits} commits, ${pushes} pushes)`,
        `  Per file modified: ${per(files)}   (${files} files)`,
        `  Per 100 lines:     ${linesChanged > 0 ? formatCost((cost / linesChanged) * 100) : "n/a"}   (+${fmtTokens(linesAdded)} / −${fmtTokens(linesRemoved)})`,
        `  Lines per dollar:  ${cost > 0 ? Math.round(linesChanged / cost) : "n/a"}`,
        `  Per active minute: ${per(duration)}   (${Math.round(duration)} min total)`,
        `  Per session:       ${per(sessions)}`,
        ``,
        `── Tool Reliability ──────────────────────────────────`,
        `  Tool calls: ${fmtTokens(toolCalls)}   errors: ${toolErrors}  (${fmtPct(toolErrorRate)} error rate)`,
        ``,
        `── Spend by Goal Category ────────────────────────────`,
        ...(goalRows.length === 0 ? ["  (no goal-category data)"] : goalRows),
      ].join("\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // ── search_artifacts ─────────────────────────────────────────────────────────

  server.registerTool(
    "search_artifacts",
    {
      description:
        "Search published artifacts (claude-artifacts MCP): title, slug/url, project, session title, the prompts that produced each version, " +
        "and stored content (visible HTML text of publish_version, new text of edit_version, served file names of publish_files, plus the text of those files " +
        "when they still existed on disk at scan time). Plain text (FTS ranked, title matches boosted) or regex. Empty query lists artifacts newest first. " +
        "Each hit shows project, versions, cost, session id and match snippets with the version they came from.",
      inputSchema: {
        query: z.string().optional().default("").describe("Text to search for (empty lists all artifacts)."),
        regex: z.boolean().optional().default(false).describe("Treat query as a regular expression (max 200 chars)."),
        fields: z.array(z.enum(["title", "content", "prompts", "meta"])).optional().describe("Fields to search (default all). meta = slug/url, project, session title."),
        kind: z.enum(["publish", "edit", "files", "create"]).optional().describe("Only artifacts with a version of this kind."),
        has_content: z.boolean().optional().default(false).describe("Only artifacts with stored text content (publish_version / edit_version)."),
        project: z.string().optional().describe("Project name/key substring filter."),
        days: z.number().optional().default(0).describe("Lookback window in days (default 0 = all time)."),
        limit: z.number().optional().default(10).describe("Max artifacts to list (default 10)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const r = searchArtifacts({
        q: input.query, regex: input.regex, fields: input.fields, kind: input.kind, hasContent: input.has_content,
        project: input.project, days: input.days, limit: input.limit, sessions: result.sessions.values(),
      });
      if (r.error) return { content: [{ type: "text", text: r.error }] };
      if (r.total === 0) return { content: [{ type: "text", text: `No matching artifacts (${r.scopeArtifacts} in scope).` }] };
      const rows = r.hits.flatMap((h) => [
        `  ${h.lastTs.slice(0, 16).replace("T", " ")}  ${h.title ?? h.slug}  [${h.projectName}]  ${h.versions} version${h.versions === 1 ? "" : "s"}  ${formatCost(h.cost)}${h.kinds.length ? `  (${h.kinds.join("/")})` : ""}`,
        `    slug ${h.slug}${h.url ? `  ${h.url}` : ""}  session ${h.primarySessionId}`,
        ...h.snippets.map((s) => `    ${s.field}${s.version ? ` ${s.version}` : ""}${s.file ? ` ${s.file}${s.disk?.newer ? ` (as on disk ${s.disk.mtime.slice(0, 10)})` : " (disk)"}` : ""}: ${s.clipStart ? "…" : ""}${s.text.replace(/\s+/g, " ")}${s.clipEnd ? "…" : ""}`),
      ]);
      const text = [
        `Artifact search: ${r.total} match${r.total === 1 ? "" : "es"} of ${r.scopeArtifacts} artifacts (${r.withContent} with stored content), showing ${r.hits.length}${r.truncated ? " [regex scan hit the time budget: partial results]" : ""}`,
        ``,
        ...rows,
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── search_prompt_history ────────────────────────────────────────────────────

  server.registerTool(
    "search_prompt_history",
    {
      description:
        "Search everything typed to Claude Code (~/.claude/history.jsonl) across all projects. Case-insensitive substring " +
        "by default (or regex). Each hit shows date, project, the prompt text, the linked session id and, when a prompt-level " +
        "match exists, that prompt's cost.",
      inputSchema: {
        query: z.string().describe("Text to search for (empty lists the most recent prompts)."),
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days (default 0 = all time)."),
        limit: z.number().optional().default(20).describe("Max hits to list (default 20)."),
        regex: z.boolean().optional().default(false).describe("Treat query as a regular expression."),
      },
    },
    async (input) => {
      const result = await getResult();
      const r = searchPrompts(input.query, { project: input.project, days: input.days, limit: input.limit, regex: input.regex, sessions: result.sessions.values() });
      if (r.error) return { content: [{ type: "text", text: r.error }] };
      if (r.total === 0) return { content: [{ type: "text", text: "No matching prompts found." }] };
      const linked = r.hits.filter((h) => h.sessionId).length;
      const rows = r.hits.map((h) => {
        const text = h.text.replace(/\s+/g, " ").slice(0, 200);
        const cost = h.promptCost !== undefined ? `  prompt cost ${formatCost(h.promptCost)}` : "";
        return `  ${new Date(h.ts).toISOString().slice(0, 16).replace("T", " ")}  ${h.projectName}${h.sessionId ? `  session ${h.sessionId}` : ""}${cost}\n    ${text}`;
      });
      const text = [
        `Prompt history: ${r.total} match${r.total === 1 ? "" : "es"}, showing ${r.hits.length} (${linked} linked to a session)${r.truncated ? " [regex scan hit the time budget: partial results]" : ""}`,
        ``,
        ...rows,
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ── get_long_term_history ────────────────────────────────────────────────────

  server.registerTool(
    "get_long_term_history",
    {
      description:
        "Long-term daily/monthly token history from Claude Code's stats cache (~/.claude/stats-cache.json), which can predate retained JSONL logs, " +
        "merged with JSONL-derived days where both exist. Each day is marked with its source (stats-cache, jsonl, both). Cost is only known for JSONL days.",
      inputSchema: {
        granularity: z.enum(["daily", "monthly"]).optional().default("monthly").describe("Row granularity (default monthly)."),
        days: z.number().optional().default(0).describe("Limit to the last N days (0 = all time)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const jsonl = result.summary.dailyStats.map((d) => ({ date: d.date, cost: d.cost, tokens: d.input_tokens + d.output_tokens }));
      const h = buildLongTermHistory(readStatsCache(), jsonl);
      if (h.days.length === 0) return { content: [{ type: "text", text: "No history found (no stats cache and no JSONL data)." }] };
      const cutoff = input.days && input.days > 0 ? cutoffDate(input.days) : null;
      const days = cutoff ? h.days.filter((d) => d.date >= cutoff) : h.days;
      const head = [
        `Long-term history: ${h.firstDate} to ${h.lastDate}`,
        h.available
          ? `Stats cache computed through ${h.lastComputedDate}. Days: ${h.statsOnlyDays} stats-cache only (no JSONL), ${h.bothDays} both, ${h.jsonlOnlyDays} JSONL only.`
          : `No stats cache found; showing JSONL-derived days only.`,
        `Tokens are input+output (stats-cache has no cache-token split); cost is JSONL-only.`,
        ``,
      ];
      let rows: string[];
      if (input.granularity === "daily") {
        rows = days.map((d) => `  ${d.date}  ${d.source.padEnd(11)} ${fmtTokens(d.tokens).padStart(8)} tok  ${(d.cost !== undefined ? formatCost(d.cost) : "—").padStart(9)}` +
          (d.messageCount !== undefined ? `  ${d.messageCount} msgs, ${d.sessionCount} sessions` : ""));
      } else {
        const monthSet = new Set(days.map((d) => d.date.slice(0, 7)));
        rows = h.months.filter((m) => monthSet.has(m.month)).map((m) =>
          `  ${m.month}  ${fmtTokens(m.tokens).padStart(8)} tok  ${(m.cost > 0 ? formatCost(m.cost) : "—").padStart(9)}  ${m.days} days (${m.statsOnlyDays} stats-cache only)`);
      }
      return { content: [{ type: "text", text: [...head, ...rows].join("\n") }] };
    }
  );

  // ── get_code_churn ───────────────────────────────────────────────────────────

  server.registerTool(
    "get_code_churn",
    {
      description:
        "Code churn / edit thrash: per file, successful Edit/Write/MultiEdit/NotebookEdit calls, distinct prompts that edited it, file-history snapshot versions, " +
        "exact reverts (an edit undoing an earlier one, or a Write restoring earlier content; compared by hash, content is never stored) and the cost of the prompts that edited it. " +
        "Thrash = any revert, or 5+ edits over 3+ prompts. Also lists files you edited outside Claude (edited_text_file) with the share you touched up after Claude edited them and the time to touch-up, and summarises the ~/.claude/file-history backup directory (names/sizes only).",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session last activity (default 0 = all time)."),
        limit: z.number().optional().default(15).describe("Max files to list (default 15)."),
        thrash_only: z.boolean().optional().default(false).describe("Only list files flagged as thrash."),
      },
    },
    async (input) => {
      const result = await getResult();
      const clipped = clipSessions(result.sessions.values(), { days: input.days, project: input.project });
      const c = buildCodeChurn(clipped, { limit: input.limit, thrashOnly: input.thrash_only });
      const he = buildHumanEdits(clipped);
      const fh = readFileHistoryStats();
      const lines = [
        `Code churn: ${c.totalEdits} edits over ${c.files} files in ${c.sessionsWithChurn} sessions; ${c.thrashFiles} thrash files (cost of their prompts ${formatCost(c.thrashCost)}), ${c.totalReverts} reverts, ${c.totalSnapshots} snapshot versions.`,
        ``,
        ...c.rows.map((r) => `  ${r.thrash ? "!" : " "} ${String(r.edits).padStart(4)} edits  ${String(r.prompts).padStart(3)} prompts  ${String(r.snapshots).padStart(3)} snaps  ${String(r.reverts).padStart(2)} reverts  ${formatCost(r.cost).padStart(9)}  ${r.path}  [${r.projectName}]`),
        ``,
        fh.exists
          ? `file-history: ${fh.sessionDirs} session dirs, ${fh.backupFiles} backups, ${fmtTokens(fh.totalBytes)}B total (largest ${fmtTokens(fh.largestBytes)}B); versions ${Object.entries(fh.byVersion).map(([k, v]) => `${k}:${v}`).join(" ") || "none"}.`
          : `file-history: directory not found.`,
        ...(he.sessionsWithEdits > 0 ? [
          ``,
          `Your edits (edited_text_file with no Claude shell command explaining it): ${he.files} files, ${he.totalEdits} edits in ${he.sessionsWithEdits} sessions; a further ${he.shellEdits} changes in ${he.shellFiles} files came from Claude's own shell/git commands (sed -i, prettier, git checkout, ...) and are not counted. You touched up ${he.touchedUpFiles} of ${he.claudeEditedFiles} files Claude edited (${(he.touchedUpPct * 100).toFixed(1)}%)${he.medianMinutes === null ? "" : `; median ${he.medianMinutes < 1 ? `${Math.round(he.medianMinutes * 60)}s` : `${he.medianMinutes.toFixed(1)}m`} after Claude's last edit (p90 ${he.p90Minutes!.toFixed(1)}m, ${he.datedFiles} dated files)`}.`,
          ...he.rows.slice(0, input.limit ?? 15).map((r) => `  ${r.touchedUp ? "!" : " "} ${String(r.userEdits).padStart(3)} yours ${String(r.shellEdits).padStart(3)} shell  ${String(r.claudeEdits).padStart(3)} Claude  ${(r.minutesAfterClaude === null ? "n/a" : `${r.minutesAfterClaude.toFixed(1)}m`).padStart(7)} after  ${r.path}  [${r.projectName}]`),
        ] : [`Your edits: none recorded.`]),
        `Note: edit counts are limited to the top 200 files per session; prompt cost is the whole prompt (all files edited in it), so rows overlap.`,
      ];
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  // ── get_api_request_stats ────────────────────────────────────────────────────

  server.registerTool(
    "get_api_request_stats",
    {
      description:
        "API request shape and routing from api-request / api-request-shape / api-request-route records: requests by requested model, query source, effort, thinking mode and beta flags, " +
        "route (provider/credential), request-size proxies (tool count, tool-definition and system-prompt characters, max_tokens), context-management usage, and requests whose response came from a different model than requested.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days by session last activity (default 0 = all time)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const a = buildApiRequestStats(result.sessions.values(), { days: input.days, project: input.project });
      if (a.requests === 0) return { content: [{ type: "text", text: "No api-request records found (older Claude Code versions do not write them)." }] };
      const list = (rows: Array<[string, number]>, n = 8) => rows.slice(0, n).map(([k, v]) => `  ${String(v).padStart(7)}  ${k}`);
      const lines = [
        `API requests: ${a.requests} in ${a.sessionsWithRequests} sessions; ${a.routeRecords} route records; ${a.withContextEdits} with context-management edits.`,
        `Request size proxies (shape-joined ${a.shapedRequests}): tools avg ${a.avgToolCount} (max ${a.maxToolCount}), tool-definition chars avg ${fmtTokens(a.avgToolChars)} (max ${fmtTokens(a.maxToolChars)}), system chars avg ${fmtTokens(a.avgSystemChars)} (max ${fmtTokens(a.maxSystemChars)}), max_tokens avg ${a.avgMaxTokens} (max ${a.maxMaxTokens}).`,
        `Model mismatches: ${a.mismatchCount} of ${a.compared} compared responses.`,
        ``, `By requested model:`, ...list(a.byModel.map((r) => [r.model, r.requests])),
        ``, `By query source:`, ...list(a.byQuerySource.map((r) => [r.source, r.requests])),
        ``, `By effort:`, ...list(a.byEffort.map((r) => [r.effort, r.requests])),
        ``, `By thinking mode:`, ...list(a.byThinking.map((r) => [r.mode, r.requests])),
        ``, `Routes (route records):`, ...list(a.routes.map((r) => [r.route, r.records])),
        ``, `Beta flags:`, ...list(a.byBeta.map((r) => [r.beta, r.requests]), 12),
        ...(a.mismatches.length ? [``, `Requested -> actual model:`, ...list(a.mismatches.map((r) => [r.pair, r.requests]))] : []),
        ``, `Note: requests are not joinable to turns by id (api-request ids differ from requestId); the model comparison pairs each request with the next new response in the same file.`,
      ];
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  server.registerTool(
    "get_recommendations",
    {
      description:
        "Ranked, dollar-quantified recommendations to cut spend: routine subagents on a cheaper model, unused skills/MCP servers, heavy hook injections, CLAUDE.md size, idle compactions, cache-miss and thinking-drop causes, and very long sessions. " +
        "Each has an estimated monthly saving (extrapolated from the window to 30 days), a confidence level, small evidence numbers and its stated assumption.",
      inputSchema: {
        project: z.string().optional().describe("Project name/path substring to filter. Omit for all projects."),
        days: z.number().optional().default(0).describe("Lookback window in days (default 0 = all time). Savings are extrapolated from this window."),
        limit: z.number().optional().default(10).describe("Max recommendations to return (default 10)."),
      },
    },
    async (input) => {
      const result = await getResult();
      const sessions = clipSessions(result.sessions.values(), { days: input.days, project: input.project });
      const recs = buildRecommendations(sessions, { days: input.days, subagents: result.subagents, limit: input.limit });
      if (recs.length === 0) return { content: [{ type: "text", text: "No recommendations: no signal above the minimum estimated saving in this window." }] };
      const top = Math.max(...recs.map((r) => r.estMonthlySavings));
      const ev = (e: { label: string; value: number; unit: string }) =>
        `${e.label} ${e.unit === "usd" ? formatCost(e.value) : e.unit === "tokens" ? fmtTokens(e.value) : e.unit === "pct" ? fmtPct(e.value) : Math.round(e.value)}`;
      const lines = [`Recommendations: ${recs.length}, each saving is an upper bound per month; they overlap, so do not add them (largest ~${formatCost(top)}/month).`, ""];
      recs.forEach((r, i) => {
        lines.push(`${i + 1}. [${r.category}, ${r.confidence} confidence] ${r.title} - save up to ~${formatCost(r.estMonthlySavings)}/mo`);
        lines.push(`   ${r.detail}`);
        lines.push(`   Evidence: ${r.evidence.map(ev).join(" · ")}  (${r.href})`);
      });
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

}
