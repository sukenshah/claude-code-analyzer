import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { readStatsCache, buildLongTermHistory } from "../src/stats-cache.js";

let dir: string, file: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "stats-test-"));
  file = join(dir, "stats-cache.json");
  writeFileSync(file, JSON.stringify({
    version: 4, lastComputedDate: "2025-02-03", firstSessionDate: "2025-01-01", totalSessions: 3, totalMessages: 30,
    dailyActivity: [
      { date: "2025-01-31", messageCount: 10, sessionCount: 1, toolCallCount: 4 },
      { date: "2025-02-01", messageCount: 20, sessionCount: 2, toolCallCount: 8 },
    ],
    dailyModelTokens: [
      { date: "2025-01-31", tokensByModel: { a: 100, b: 50 } },
      { date: "2025-02-01", tokensByModel: { a: 200 } },
      { date: "2025-02-02", tokensByModel: { a: 7 } },
    ],
    modelUsage: {},
  }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("stats cache", () => {
  test("parses and unions daily activity and tokens", () => {
    const s = readStatsCache(file)!;
    expect(s.days.map((d) => d.date)).toEqual(["2025-01-31", "2025-02-01", "2025-02-02"]);
    expect(s.days[0]).toMatchObject({ tokens: 150, messageCount: 10 });
    expect(s.days[2]).toMatchObject({ tokens: 7, messageCount: 0 });
  });
  test("missing or malformed file yields null", () => {
    expect(readStatsCache(join(dir, "none.json"))).toBeNull();
    const bad = join(dir, "bad.json"); writeFileSync(bad, "{");
    expect(readStatsCache(bad)).toBeNull();
  });
  test("merge marks sources, prefers JSONL values, builds months", () => {
    const h = buildLongTermHistory(readStatsCache(file), [
      { date: "2025-02-01", cost: 1.5, tokens: 210 },
      { date: "2025-02-05", cost: 2, tokens: 40 },
    ]);
    expect(h.days.map((d) => [d.date, d.source])).toEqual([
      ["2025-01-31", "stats-cache"], ["2025-02-01", "both"], ["2025-02-02", "stats-cache"], ["2025-02-05", "jsonl"],
    ]);
    expect(h.days[1]).toMatchObject({ tokens: 210, statsTokens: 200, jsonlTokens: 210, cost: 1.5 });
    expect(h).toMatchObject({ statsOnlyDays: 2, bothDays: 1, jsonlOnlyDays: 1, firstDate: "2025-01-31", lastDate: "2025-02-05" });
    expect(h.months).toEqual([
      { month: "2025-01", tokens: 150, cost: 0, days: 1, statsOnlyDays: 1 },
      { month: "2025-02", tokens: 257, cost: 3.5, days: 3, statsOnlyDays: 1 },
    ]);
  });
  test("no stats cache: JSONL only", () => {
    const h = buildLongTermHistory(null, [{ date: "2025-02-05", cost: 2, tokens: 40 }]);
    expect(h.available).toBe(false);
    expect(h.jsonlOnlyDays).toBe(1);
  });
});
