import type { SessionRecord } from "./types.js";

const costCache = new WeakMap<SessionRecord, Map<string, number>>();

/** promptId -> cost over all turns of the session (main + subagents), memoised per session object. */
export function promptCostsBySession(session: SessionRecord): Map<string, number> {
  let m = costCache.get(session);
  if (m) return m;
  m = new Map<string, number>();
  for (const t of session.turns) if (t.promptId) m.set(t.promptId, (m.get(t.promptId) ?? 0) + t.cost.totalCost);
  costCache.set(session, m);
  return m;
}

export interface SessionFilter {
  days?: number;
  /** Substring match on project key/name (MCP tools). */
  project?: string;
  /** Exact project key match (UI). */
  projectKey?: string;
}

function cutoffDate(days?: number): string | null {
  return days && days > 0 ? new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10) : null;
}

/** Sessions whose last activity is within `days` (UTC date compare), matching `projectKey` exactly and/or `project` by substring. Whole sessions are kept; see clipSessions to trim turns. */
export function filterSessions(sessions: Iterable<SessionRecord>, opts: SessionFilter = {}): SessionRecord[] {
  const cutoff = cutoffDate(opts.days);
  const proj = opts.project?.toLowerCase();
  return [...sessions].filter((s) =>
    (!cutoff || s.lastTimestamp.slice(0, 10) >= cutoff) &&
    (!opts.projectKey || s.projectKey === opts.projectKey) &&
    (!proj || s.projectKey.toLowerCase().includes(proj) || s.projectName.toLowerCase().includes(proj)));
}

/**
 * Like filterSessions, but when `days` is set each session is copied with its turns and timeline clipped to the
 * window (UTC date >= cutoff), and totals/totalCost/firstTimestamp recomputed from the kept turns. Sessions with no
 * in-window turns are dropped. Without `days` this is identical to filterSessions.
 */
export function clipSessions(sessions: Iterable<SessionRecord>, opts: SessionFilter = {}): SessionRecord[] {
  const cutoff = cutoffDate(opts.days);
  const list = filterSessions(sessions, opts);
  if (!cutoff) return list;
  const out: SessionRecord[] = [];
  for (const s of list) {
    const turns = s.turns.filter((t) => t.timestamp.slice(0, 10) >= cutoff);
    if (turns.length === 0) continue;
    if (turns.length === s.turns.length) { out.push(s); continue; }
    const totals = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    let totalCost = 0;
    for (const t of turns) {
      totals.input_tokens += t.usage.input_tokens;
      totals.output_tokens += t.usage.output_tokens;
      totals.cache_creation_input_tokens += t.usage.cache_creation_input_tokens;
      totals.cache_read_input_tokens += t.usage.cache_read_input_tokens;
      totalCost += t.cost.totalCost;
    }
    const meta = s.meta.timeline ? { ...s.meta, timeline: s.meta.timeline.filter((e) => e.ts.slice(0, 10) >= cutoff) } : s.meta;
    out.push({ ...s, turns, totals, totalCost, firstTimestamp: turns[0]!.timestamp, meta });
  }
  return out;
}
