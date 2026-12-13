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

/** Sessions whose last activity is within `days` (UTC date compare) and whose project key/name contains `project`. */
export function filterSessions(sessions: Iterable<SessionRecord>, opts: { days?: number; project?: string } = {}): SessionRecord[] {
  let cutoff: string | null = null;
  if (opts.days && opts.days > 0) cutoff = new Date(Date.now() - opts.days * 86400_000).toISOString().slice(0, 10);
  const proj = opts.project?.toLowerCase();
  return [...sessions].filter((s) =>
    (!cutoff || s.lastTimestamp.slice(0, 10) >= cutoff) &&
    (!proj || s.projectKey.toLowerCase().includes(proj) || s.projectName.toLowerCase().includes(proj)));
}
