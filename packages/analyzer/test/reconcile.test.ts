import { test, describe, expect } from "vitest";
import { buildCostReconciliation, reconcileSession, addReportedCost } from "../src/reconcile.js";
import { emptyMeta } from "../src/parser.js";
import type { TurnRecord, SessionRecord, ReportedCost } from "../src/types.js";

function turn(model: string, totalCost: number, timestamp = "2026-01-01T00:00:00.000Z"): TurnRecord {
  return {
    uuid: Math.random().toString(), parentUuid: null, sessionId: "s", projectKey: "p",
    timestamp, model,
    usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    cost: { inputCost: 0, outputCost: 0, cacheWriteCost: 0, cacheReadCost: 0, totalCost },
    isSubagent: false, agentId: null, sourceFile: "/f", cacheMissTokens: 0, cacheMissReason: null,
    ephemeral5mTokens: 0, ephemeral1hTokens: 0, messageId: null, thinkingTokens: 0,
    promptId: null, promptOrigin: null, toolUseCount: 0, effort: null,
  };
}

function reported(byModel: Record<string, number>): ReportedCost {
  const costUsd = Object.values(byModel).reduce((a, b) => a + b, 0);
  return {
    costUsd, apiDurationMs: 0, toolDurationMs: 0, wallDurationMs: 0, linesAdded: 0, linesRemoved: 0, segments: 1, coveredThrough: null, windows: [],
    byModel: Object.fromEntries(Object.entries(byModel).map(([m, c]) => [m, { costUsd: c, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }])),
  };
}

function session(id: string, turns: TurnRecord[], rc: ReportedCost | null): SessionRecord {
  return {
    sessionId: id, projectKey: "p", projectName: "proj", firstTimestamp: "", lastTimestamp: "2026-01-01T00:00:00.000Z",
    turns, totals: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    totalCost: turns.reduce((s, t) => s + t.cost.totalCost, 0), hasSubagents: false, subagentCount: 0,
    meta: { ...emptyMeta(), reportedCost: rc },
  };
}

describe("buildCostReconciliation", () => {
  test("hasUnknownModelCost (fallback pricing) is flagged per session and counted", () => {
    const flagged = { ...reported({ fable: 43 }), unknownModelCost: true };
    const rec = buildCostReconciliation([
      session("a", [turn("fable", 74)], flagged),
      session("b", [turn("opus", 5)], reported({ opus: 5 })),
    ]);
    expect(rec.sessionsWithUnknownModelCost).toBe(1);
    expect(rec.sessions.find((r) => r.sessionId === "a")!.unknownModelCost).toBe(true);
    expect(rec.sessions.find((r) => r.sessionId === "b")!.unknownModelCost).toBe(false);
    expect(addReportedCost(flagged, reported({ opus: 1 }))!.unknownModelCost).toBe(true);
  });

  test("totals, per-model deltas, drift list; sessions without reported cost excluded", () => {
    const sessions = [
      session("a", [turn("opus", 10), turn("sonnet", 2)], reported({ opus: 10, sonnet: 2 })),
      session("b", [turn("opus", 5)], reported({ opus: 8 })),
      session("c", [turn("opus", 100)], null),
    ];
    const r = buildCostReconciliation(sessions, { driftThresholdPct: 5 });
    expect(r.sessionsCompared).toBe(2);
    expect(r.sessionsWithoutReport).toBe(1);
    expect(r.computedCost).toBeCloseTo(17);
    expect(r.reportedCost).toBeCloseTo(20);
    expect(r.deltaPct).toBeCloseTo(-15);
    expect(r.byModel.find((m) => m.model === "opus")).toMatchObject({ computedCost: 15, reportedCost: 18 });
    expect(r.driftingSessions.map((s) => s.sessionId)).toEqual(["b"]);
    expect(r.driftingSessions[0]!.deltaPct).toBeCloseTo(-37.5);
  });

  test("turns after coveredThrough are excluded and reported as unreported tail", () => {
    const rc = { ...reported({ opus: 10 }), coveredThrough: "2026-01-02T00:00:00.000Z" };
    const r = buildCostReconciliation([
      session("a", [turn("opus", 10, "2026-01-01T00:00:00.000Z"), turn("opus", 4, "2026-01-03T00:00:00.000Z")], rc),
    ]);
    expect(r.computedCost).toBeCloseTo(10);
    expect(r.deltaPct).toBeCloseTo(0);
    expect(r.unreportedTailCost).toBeCloseTo(4);
    expect(r.sessions[0]!.coveredThrough).toBe("2026-01-02T00:00:00.000Z");
  });

  test("crash gap: a crashed segment's unflushed turns are tail, not drift", () => {
    // Segment A (started day 1) flushed at 01:00, then logged a turn and crashed; B resumed on day 2.
    const rc: ReportedCost = {
      ...reported({ opus: 3 }), segments: 2, coveredThrough: "2026-01-02T01:00:00.000Z",
      windows: [
        { start: "2026-01-01T00:00:00.000Z", coveredThrough: "2026-01-01T01:00:00.000Z" },
        { start: "2026-01-02T00:00:00.000Z", coveredThrough: "2026-01-02T01:00:00.000Z" },
      ],
    };
    const s = session("a", [
      turn("opus", 1, "2026-01-01T00:30:00.000Z"),
      turn("opus", 5, "2026-01-01T02:00:00.000Z"), // A's unflushed tail
      turn("opus", 2, "2026-01-02T00:30:00.000Z"),
      turn("opus", 7, "2026-01-02T03:00:00.000Z"), // B still running
    ], rc);
    const row = reconcileSession(s)!;
    expect(row.computedCost).toBeCloseTo(3);
    expect(row.deltaPct).toBeCloseTo(0);
    expect(row.unreportedTailCost).toBeCloseTo(12);
    expect(row.segments).toBe(2);
    expect(row.byModel).toEqual([{ model: "opus", computedCost: 3, reportedCost: 3, delta: 0, deltaPct: 0 }]);
    expect(buildCostReconciliation([s]).driftingSessions).toEqual([]);
  });

  test("reconcileSession: null without a report", () => {
    expect(reconcileSession(session("x", [turn("opus", 1)], null))).toBeNull();
  });

  test("empty input", () => {
    const r = buildCostReconciliation([]);
    expect(r.sessionsCompared).toBe(0);
    expect(r.deltaPct).toBe(0);
  });
});

describe("addReportedCost", () => {
  test("null handling and summing", () => {
    expect(addReportedCost(null, null)).toBeNull();
    const a = reported({ opus: 1 });
    expect(addReportedCost(a, null)).toBe(a);
    const s = addReportedCost(a, reported({ opus: 2, haiku: 1 }))!;
    expect(s.costUsd).toBe(4);
    expect(s.segments).toBe(2);
    expect(s.byModel.opus!.costUsd).toBe(3);
    const w = { start: "2026-01-01T00:00:00.000Z", coveredThrough: "2026-01-01T01:00:00.000Z" };
    expect(addReportedCost({ ...a, windows: [w] }, { ...a, windows: [w] })!.windows).toHaveLength(2);
  });
});
