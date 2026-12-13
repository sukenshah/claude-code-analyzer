import type { ReportedCost, SessionRecord } from "./types.js";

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
  // Cost of turns logged after the last cost-state record (not yet reported).
  unreportedTailCost: number;
  coveredThrough: string | null;
}

export interface CostReconciliation {
  sessionsCompared: number;
  sessionsWithoutReport: number;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
  unreportedTailCost: number;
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
    byModel,
  };
}

/** Percent by which computed differs from reported (negative = we under-count). */
function pct(computed: number, reported: number): number {
  return reported > 0 ? ((computed - reported) / reported) * 100 : 0;
}

/**
 * Compare our token-priced cost with Claude Code's self-reported cost, for sessions that
 * have cost-state records. Sessions without a report are counted but excluded from totals.
 */
export function buildCostReconciliation(
  sessions: Iterable<SessionRecord>,
  opts: { driftThresholdPct?: number } = {},
): CostReconciliation {
  const driftThresholdPct = opts.driftThresholdPct ?? 5;
  const rows: SessionReconciliation[] = [];
  const models = new Map<string, { computed: number; reported: number }>();
  let without = 0;

  for (const s of sessions) {
    const rc = s.meta.reportedCost;
    if (!rc) { without++; continue; }
    // Compare only turns the report covers; later turns belong to a not-yet-flushed process.
    const covered = rc.coveredThrough
      ? s.turns.filter((t) => t.timestamp <= rc.coveredThrough!)
      : s.turns;
    const computed = covered.reduce((a, t) => a + t.cost.totalCost, 0);
    rows.push({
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
    });
    for (const t of covered) {
      const m = models.get(t.model) ?? { computed: 0, reported: 0 };
      m.computed += t.cost.totalCost;
      models.set(t.model, m);
    }
    for (const [model, u] of Object.entries(rc.byModel)) {
      const m = models.get(model) ?? { computed: 0, reported: 0 };
      m.reported += u.costUsd;
      models.set(model, m);
    }
  }

  const computedCost = rows.reduce((a, r) => a + r.computedCost, 0);
  const reportedCost = rows.reduce((a, r) => a + r.reportedCost, 0);
  const byModel = [...models.entries()]
    .map(([model, m]) => ({ model, computedCost: m.computed, reportedCost: m.reported, delta: m.computed - m.reported, deltaPct: pct(m.computed, m.reported) }))
    .sort((a, b) => b.reportedCost - a.reportedCost);
  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return {
    sessionsCompared: rows.length,
    sessionsWithoutReport: without,
    computedCost,
    reportedCost,
    delta: computedCost - reportedCost,
    deltaPct: pct(computedCost, reportedCost),
    unreportedTailCost: rows.reduce((a, r) => a + r.unreportedTailCost, 0),
    driftThresholdPct,
    byModel,
    sessions: rows,
    driftingSessions: rows.filter((r) => Math.abs(r.deltaPct) > driftThresholdPct),
  };
}
