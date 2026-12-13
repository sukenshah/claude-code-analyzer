import { existsSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";

export interface StatsCacheDay {
  date: string; // YYYY-MM-DD
  messageCount: number;
  sessionCount: number;
  toolCallCount: number;
  /** Tokens per model as recorded by Claude Code (no cost, no per-category split). */
  tokensByModel: Record<string, number>;
  tokens: number;
}

export interface StatsCache {
  version: number;
  lastComputedDate: string;
  firstSessionDate: string;
  totalSessions: number;
  totalMessages: number;
  days: StatsCacheDay[]; // ascending by date
}

export function resolveStatsCacheFile(): string {
  return process.env.CLAUDE_STATS_CACHE_FILE || join(homedir(), ".claude", "stats-cache.json");
}

const cache = new Map<string, { key: string; value: StatsCache | null }>();
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Parsed stats cache (daily activity + daily model tokens), cached by mtime + size; null if missing/unreadable. */
export function readStatsCache(file = resolveStatsCacheFile()): StatsCache | null {
  if (!existsSync(file)) return null;
  let key = "";
  try { const st = statSync(file); key = `${st.mtimeMs}:${st.size}`; } catch { return null; }
  const hit = cache.get(file);
  if (hit && hit.key === key) return hit.value;
  let value: StatsCache | null = null;
  try {
    const o = JSON.parse(readFileSync(file, "utf8"));
    const days = new Map<string, StatsCacheDay>();
    const day = (date: string): StatsCacheDay => {
      let d = days.get(date);
      if (!d) { d = { date, messageCount: 0, sessionCount: 0, toolCallCount: 0, tokensByModel: {}, tokens: 0 }; days.set(date, d); }
      return d;
    };
    for (const a of Array.isArray(o?.dailyActivity) ? o.dailyActivity : []) {
      if (typeof a?.date !== "string") continue;
      const d = day(a.date);
      d.messageCount = num(a.messageCount); d.sessionCount = num(a.sessionCount); d.toolCallCount = num(a.toolCallCount);
    }
    for (const m of Array.isArray(o?.dailyModelTokens) ? o.dailyModelTokens : []) {
      if (typeof m?.date !== "string" || !m.tokensByModel || typeof m.tokensByModel !== "object") continue;
      const d = day(m.date);
      for (const [model, n] of Object.entries(m.tokensByModel)) {
        d.tokensByModel[model] = num(n);
        d.tokens += num(n);
      }
    }
    value = {
      version: num(o?.version),
      lastComputedDate: typeof o?.lastComputedDate === "string" ? o.lastComputedDate : "",
      firstSessionDate: typeof o?.firstSessionDate === "string" ? o.firstSessionDate : "",
      totalSessions: num(o?.totalSessions), totalMessages: num(o?.totalMessages),
      days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    };
  } catch { value = null; }
  cache.set(file, { key, value });
  return value;
}

export interface JsonlDay { date: string; cost: number; tokens: number; } // tokens = input + output

export interface LongTermDay {
  date: string;
  source: "stats-cache" | "jsonl" | "both";
  /** Input+output tokens: JSONL value when present, else stats-cache. */
  tokens: number;
  statsTokens?: number;
  jsonlTokens?: number;
  /** Cost is only known from JSONL. */
  cost?: number;
  messageCount?: number;
  sessionCount?: number;
  toolCallCount?: number;
}

export interface LongTermHistory {
  available: boolean;
  lastComputedDate: string;
  firstDate: string;
  lastDate: string;
  days: LongTermDay[];
  months: Array<{ month: string; tokens: number; cost: number; days: number; statsOnlyDays: number }>;
  statsOnlyDays: number; // days present only in the stats cache (pre-JSONL / pruned)
  bothDays: number;
  jsonlOnlyDays: number;
}

/**
 * Timezone caveat: stats-cache dates are Claude Code local-time days, JSONL days are UTC (`timestamp.slice(0,10)` in aggregator),
 * so near-midnight activity can land on adjacent dates in the two sources. Not reconciled; matched by date string only.
 * Merge stats-cache days with JSONL-derived days (union by date; both -> JSONL tokens/cost win, stats kept alongside). */
export function buildLongTermHistory(stats: StatsCache | null, jsonl: JsonlDay[]): LongTermHistory {
  const byDate = new Map<string, LongTermDay>();
  for (const s of stats?.days ?? []) {
    byDate.set(s.date, {
      date: s.date, source: "stats-cache", tokens: s.tokens, statsTokens: s.tokens,
      messageCount: s.messageCount, sessionCount: s.sessionCount, toolCallCount: s.toolCallCount,
    });
  }
  for (const j of jsonl) {
    const ex = byDate.get(j.date);
    if (ex) { ex.source = "both"; ex.jsonlTokens = j.tokens; ex.tokens = j.tokens; ex.cost = j.cost; }
    else byDate.set(j.date, { date: j.date, source: "jsonl", tokens: j.tokens, jsonlTokens: j.tokens, cost: j.cost });
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const months = new Map<string, { month: string; tokens: number; cost: number; days: number; statsOnlyDays: number }>();
  for (const d of days) {
    const k = d.date.slice(0, 7);
    const m = months.get(k) ?? { month: k, tokens: 0, cost: 0, days: 0, statsOnlyDays: 0 };
    m.tokens += d.tokens; m.cost += d.cost ?? 0; m.days++;
    if (d.source === "stats-cache") m.statsOnlyDays++;
    months.set(k, m);
  }
  return {
    available: !!stats,
    lastComputedDate: stats?.lastComputedDate ?? "",
    firstDate: days[0]?.date ?? "", lastDate: days[days.length - 1]?.date ?? "",
    days, months: [...months.values()],
    statsOnlyDays: days.filter((d) => d.source === "stats-cache").length,
    bothDays: days.filter((d) => d.source === "both").length,
    jsonlOnlyDays: days.filter((d) => d.source === "jsonl").length,
  };
}
