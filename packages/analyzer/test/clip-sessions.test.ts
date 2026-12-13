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
