import type { ReportedCost, SessionRecord, TurnRecord } from "./types.js";

export interface ModelReconciliation {
  model: string;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
}

export interface SessionReconciliation {
  sessionId: string;
  projectKey: string;
  projectName: string;
  title: string | null;
  lastTimestamp: string;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
  // Cost of turns outside every reported segment window: after a process's last
  // cost-state flush (still running, or crashed before flushing) — excluded from the comparison.
  unreportedTailCost: number;
  coveredThrough: string | null;
  // Process segments (cost-state startTime values) summed into reportedCost.
  segments: number;
  // Claude Code flagged hasUnknownModelCost: it priced some model at a fallback rate, so drift here is not ours.
  unknownModelCost: boolean;
  byModel: ModelReconciliation[];
}

export interface CostReconciliation {
  sessionsCompared: number;
  sessionsWithoutReport: number;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
  unreportedTailCost: number;
  // Sessions whose report Claude Code flagged hasUnknownModelCost (fallback pricing; reported cost unreliable).
  sessionsWithUnknownModelCost: number;
  driftThresholdPct: number;
  byModel: ModelReconciliation[];
  sessions: SessionReconciliation[];
  driftingSessions: SessionReconciliation[];
}

function maxTs(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/** Sum two reported-cost values (segments of one session, or main + other files). */
export function addReportedCost(a: ReportedCost | null, b: ReportedCost | null): ReportedCost | null {
  if (!a) return b;
  if (!b) return a;
  const byModel: ReportedCost["byModel"] = {};
  for (const src of [a.byModel, b.byModel]) {
    for (const [m, u] of Object.entries(src)) {
      const cur = byModel[m] ?? { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      byModel[m] = {
        costUsd: cur.costUsd + u.costUsd,
        inputTokens: cur.inputTokens + u.inputTokens,
        outputTokens: cur.outputTokens + u.outputTokens,
        cacheReadTokens: cur.cacheReadTokens + u.cacheReadTokens,
        cacheWriteTokens: cur.cacheWriteTokens + u.cacheWriteTokens,
      };
    }
  }
  return {
    costUsd: a.costUsd + b.costUsd,
    apiDurationMs: a.apiDurationMs + b.apiDurationMs,
    toolDurationMs: a.toolDurationMs + b.toolDurationMs,
    wallDurationMs: a.wallDurationMs + b.wallDurationMs,
    linesAdded: a.linesAdded + b.linesAdded,
    linesRemoved: a.linesRemoved + b.linesRemoved,
    segments: a.segments + b.segments,
    coveredThrough: maxTs(a.coveredThrough, b.coveredThrough),
    windows: [...(a.windows ?? []), ...(b.windows ?? [])],
    unknownModelCost: !!(a.unknownModelCost || b.unknownModelCost),
    byModel,
  };
}

/** Percent by which computed differs from reported (negative = we under-count). */
function pct(computed: number, reported: number): number {
  return reported > 0 ? ((computed - reported) / reported) * 100 : 0;
}

/**
 * Whether a turn falls inside the report: within some segment's [start, coveredThrough].
 * Pre-v8 data without windows falls back to the session-wide coveredThrough.
 */
export function isTurnReported(ts: string, rc: ReportedCost): boolean {
  const windows = rc.windows ?? [];
  if (windows.length === 0) return !rc.coveredThrough || ts <= rc.coveredThrough;
  return windows.some((w) => (!w.start || ts >= w.start) && (!w.coveredThrough || ts <= w.coveredThrough));
}

function modelRows(computed: Map<string, number>, reported: Map<string, number>): ModelReconciliation[] {
  const models = new Set([...computed.keys(), ...reported.keys()]);
  return [...models]
    .map((model) => {
      const c = computed.get(model) ?? 0;
      const r = reported.get(model) ?? 0;
      return { model, computedCost: c, reportedCost: r, delta: c - r, deltaPct: pct(c, r) };
    })
    .sort((a, b) => b.reportedCost - a.reportedCost);
}

/** Reconcile one session's computed cost with Claude Code's report; null when it has no cost-state. */
export function reconcileSession(s: SessionRecord): SessionReconciliation | null {
  const rc = s.meta.reportedCost;
  if (!rc) return null;
  // Compare only turns the report covers; the rest were never flushed by their process.
  const covered: TurnRecord[] = s.turns.filter((t) => isTurnReported(t.timestamp, rc));
  const computed = covered.reduce((a, t) => a + t.cost.totalCost, 0);
  const cByModel = new Map<string, number>();
  for (const t of covered) cByModel.set(t.model, (cByModel.get(t.model) ?? 0) + t.cost.totalCost);
  const rByModel = new Map(Object.entries(rc.byModel).map(([m, u]) => [m, u.costUsd] as const));
  return {
    sessionId: s.sessionId,
    projectKey: s.projectKey,
    projectName: s.projectName,
    title: s.meta.aiTitle,
    lastTimestamp: s.lastTimestamp,
    computedCost: computed,
    reportedCost: rc.costUsd,
    delta: computed - rc.costUsd,
    deltaPct: pct(computed, rc.costUsd),
    unreportedTailCost: s.totalCost - computed,
    coveredThrough: rc.coveredThrough,
    segments: rc.segments,
    unknownModelCost: !!rc.unknownModelCost,
    byModel: modelRows(cByModel, rByModel),
  };
}

/**
 * Compare our token-priced cost with Claude Code's self-reported cost, for sessions that
 * have cost-state records. Sessions without a report are counted but excluded from totals.
 */
/** Default |drift| % above which a session/total is flagged. */
export const DEFAULT_DRIFT_THRESHOLD_PCT = 5;

export function buildCostReconciliation(
  sessions: Iterable<SessionRecord>,
  opts: { driftThresholdPct?: number } = {},
): CostReconciliation {
  const driftThresholdPct = opts.driftThresholdPct ?? DEFAULT_DRIFT_THRESHOLD_PCT;
  const rows: SessionReconciliation[] = [];
  const computedByModel = new Map<string, number>();
  const reportedByModel = new Map<string, number>();
  let without = 0;

  for (const s of sessions) {
    const row = reconcileSession(s);
    if (!row) { without++; continue; }
    rows.push(row);
    for (const m of row.byModel) {
      computedByModel.set(m.model, (computedByModel.get(m.model) ?? 0) + m.computedCost);
      reportedByModel.set(m.model, (reportedByModel.get(m.model) ?? 0) + m.reportedCost);
    }
  }

  const computedCost = rows.reduce((a, r) => a + r.computedCost, 0);
  const reportedCost = rows.reduce((a, r) => a + r.reportedCost, 0);
  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return {
    sessionsCompared: rows.length,
    sessionsWithoutReport: without,
    computedCost,
    reportedCost,
    delta: computedCost - reportedCost,
    deltaPct: pct(computedCost, reportedCost),
    unreportedTailCost: rows.reduce((a, r) => a + r.unreportedTailCost, 0),
    sessionsWithUnknownModelCost: rows.filter((r) => r.unknownModelCost).length,
    driftThresholdPct,
    byModel: modelRows(computedByModel, reportedByModel),
    sessions: rows,
    driftingSessions: rows.filter((r) => Math.abs(r.deltaPct) > driftThresholdPct),
  };
}
