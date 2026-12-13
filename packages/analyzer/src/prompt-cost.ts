import { clipInjections } from "./injections.js";
import type { SessionMeta, SessionRecord } from "./types.js";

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

/** Copy of `meta` with every timestamped list restricted to UTC dates >= cutoff (YYYY-MM-DD). Aggregate counters without a time (tool calls, hook totals, ...) are left as is. */
export function clipMeta(meta: SessionMeta, cutoff: string): SessionMeta {
  const inWin = (ts: string | undefined) => !!ts && ts.slice(0, 10) >= cutoff;
  const cutoffMs = Date.parse(`${cutoff}T00:00:00Z`);
  const m: SessionMeta = { ...meta };
  if (m.timeline) m.timeline = m.timeline.filter((e) => inWin(e.ts));
  if (m.compactEvents) m.compactEvents = m.compactEvents.filter((e) => inWin(e.timestamp));
  if (m.thinkingDrops) m.thinkingDrops = m.thinkingDrops.filter((e) => inWin(e.timestamp));
  if (m.permissionTimeline) m.permissionTimeline = m.permissionTimeline.filter((e) => inWin(e.ts));
  if (m.instructionLoads) m.instructionLoads = m.instructionLoads.filter((e) => inWin(e.ts));
  if (m.contextInjections) m.contextInjections = clipInjections(m.contextInjections, cutoffMs);
  if (m.humanEdits) m.humanEdits = m.humanEdits.filter((e) => inWin(e.lastTs));
  if (m.scheduledFires) m.scheduledFires = m.scheduledFires.filter((e) => inWin(e.ts));
  if (m.artifacts) m.artifacts = m.artifacts.filter((e) => inWin(e.lastTs));
  if (m.backgroundTasks) m.backgroundTasks = m.backgroundTasks.filter((e) => !(e.startTs || e.endTs) || inWin(e.endTs ?? e.startTs));
  if (m.skills) m.skills = { ...m.skills, invocations: m.skills.invocations.filter((e) => inWin(e.ts)) };
  if (m.fileChurn) {
    m.fileChurn = m.fileChurn.flatMap((c) => {
      if (!c.editTs || c.editTs.length === 0) return [c];
      const keep = c.editTs.filter(inWin);
      if (keep.length === c.editTs.length) return [c];
      const edits = Math.max(0, c.edits - (c.editTs.length - keep.length));
      return edits > 0 ? [{ ...c, edits, editTs: keep }] : [];
    });
  }
  return m;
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
    if (turns.length === s.turns.length) { out.push({ ...s, meta: clipMeta(s.meta, cutoff) }); continue; }
    const totals = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    let totalCost = 0;
    for (const t of turns) {
      totals.input_tokens += t.usage.input_tokens;
      totals.output_tokens += t.usage.output_tokens;
      totals.cache_creation_input_tokens += t.usage.cache_creation_input_tokens;
      totals.cache_read_input_tokens += t.usage.cache_read_input_tokens;
      totalCost += t.cost.totalCost;
    }
    const meta = clipMeta(s.meta, cutoff);
    out.push({ ...s, turns, totals, totalCost, firstTimestamp: turns[0]!.timestamp, meta });
  }
  return out;
}
