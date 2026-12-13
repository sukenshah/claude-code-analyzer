import { test, expect } from "vitest";
import { clipSessions, filterSessions } from "../src/prompt-cost.js";
import type { SessionRecord, TurnRecord } from "../src/types.js";

const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();
const turn = (n: number, cost: number): TurnRecord => ({
  timestamp: day(n), usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 },
  cost: { totalCost: cost },
} as unknown as TurnRecord);
const sess = (key: string, turns: TurnRecord[]): SessionRecord => ({
  sessionId: key, projectKey: key, projectName: key, firstTimestamp: turns[0]!.timestamp, lastTimestamp: turns[turns.length - 1]!.timestamp,
  turns, totals: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, totalCost: turns.reduce((a, t) => a + t.cost.totalCost, 0),
  hasSubagents: false, subagentCount: 0,
  meta: { timeline: [{ ts: day(30), kind: "prompt" }, { ts: day(1), kind: "prompt" }] },
} as unknown as SessionRecord);

test("clipSessions keeps only in-window turns and recomputes totals", () => {
  const s = sess("a", [turn(30, 10), turn(1, 1)]);
  const [c] = clipSessions([s], { days: 7 });
  expect(c!.turns).toHaveLength(1);
  expect(c!.totalCost).toBe(1);
  expect(c!.totals.cache_read_input_tokens).toBe(4);
  expect(c!.meta.timeline).toHaveLength(1);
  expect(s.turns).toHaveLength(2); // original untouched
});

test("clipSessions without days is a plain filter; drops sessions with no in-window turns", () => {
  const a = sess("a", [turn(30, 10)]);
  expect(clipSessions([a], {})).toEqual([a]);
  expect(clipSessions([a], { days: 7 })).toEqual([]);
});

test("projectKey is exact, project is substring", () => {
  const parent = sess("-Users-x-repo", [turn(1, 1)]);
  const child = sess("-Users-x-repo-sub", [turn(1, 1)]);
  expect(filterSessions([parent, child], { project: "-Users-x-repo" })).toHaveLength(2);
  expect(filterSessions([parent, child], { projectKey: "-Users-x-repo" })).toEqual([parent]);
});

test("clipSessions also clips every timestamped meta list to the window", () => {
  const old = day(30), recent = day(1);
  const s = sess("a", [turn(30, 10), turn(1, 1)]);
  s.meta = {
    compactEvents: [{ timestamp: old }, { timestamp: recent }], thinkingDrops: [{ timestamp: old }, { timestamp: recent }],
    permissionTimeline: [{ ts: old }, { ts: recent }], instructionLoads: [{ ts: old }, { ts: recent }],
    contextInjections: [{ kind: "hook", name: "n", event: "", agentId: null, count: 3, chars: 30, ts: [Date.parse(old) / 1000, Date.parse(old) / 1000 + 1, Date.parse(recent) / 1000] }, { kind: "mcp", name: "m", event: "", agentId: null, count: 1, chars: 5, ts: [Date.parse(old) / 1000] }],
    humanEdits: [{ path: "o", lastTs: old }, { path: "r", lastTs: recent }],
    fileChurn: [{ path: "f", edits: 3, editTs: [old, old, recent], prompts: [], snapshots: 0, reverts: 0 }, { path: "g", edits: 1, editTs: [old], prompts: [], snapshots: 0, reverts: 0 }],
    skills: { invocations: [{ ts: old }, { ts: recent }], listing: {} },
    artifacts: [{ slug: "o", lastTs: old }, { slug: "r", lastTs: recent }], scheduledFires: [{ ts: old }, { ts: recent }],
    backgroundTasks: [{ id: "1", endTs: old }, { id: "2", endTs: recent }],
  } as never;
  const m = clipSessions([s], { days: 7 })[0]!.meta;
  expect(m.compactEvents).toHaveLength(1);
  expect(m.thinkingDrops).toHaveLength(1);
  expect(m.permissionTimeline).toHaveLength(1);
  expect(m.instructionLoads).toHaveLength(1);
  expect(m.contextInjections).toHaveLength(1);
  expect(m.contextInjections![0]).toMatchObject({ name: "n", count: 1, chars: 10 });
  expect(m.humanEdits!.map((h) => h.path)).toEqual(["r"]);
  expect(m.fileChurn).toHaveLength(1);
  expect(m.fileChurn![0]).toMatchObject({ path: "f", edits: 1 });
  expect(m.skills!.invocations).toHaveLength(1);
  expect(m.artifacts).toHaveLength(1);
  expect(m.scheduledFires).toHaveLength(1);
  expect(m.backgroundTasks).toHaveLength(1);
});
