import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildCompactionQuality, buildPermissionModeStats } from "../src/analytics.js";
import type { ScanEntry, SessionRecord, TurnRecord } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "cp-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[]) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent: false, agentId: null };
  return parseFile(entry);
}
const ts = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const boundary = (s: number) => ({ type: "system", subtype: "compact_boundary", uuid: `b${s}`, timestamp: ts(s), compactMetadata: { trigger: "auto", preTokens: 1000, postTokens: 100, durationMs: 5 } });
const fileAtt = (s: number, chars: number) => ({ type: "attachment", uuid: `f${s}`, timestamp: ts(s), attachment: { type: "file", filename: "a", content: { type: "text", file: { filePath: "a", content: "x".repeat(chars), numLines: 1 } } } });
const ref = (s: number) => ({ type: "attachment", uuid: `r${s}`, timestamp: ts(s), attachment: { type: "compact_file_reference", filename: "a", displayPath: "a", pathOnly: true } });
const idle = (s: number) => ({ type: "system", subtype: "informational", level: "notice", uuid: `i${s}`, timestamp: ts(s), content: "Compacted while idle, before the prompt cache expired" });
const asst = (s: number) => ({ type: "assistant", uuid: `a${s}`, timestamp: ts(s), message: { id: `m${s}`, model: "claude-sonnet-4-5", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "hi" }] } });

describe("compaction quality", () => {
  test("idle flag, re-attached files and refs counted until the next assistant line", async () => {
    const { meta } = await parse([
      boundary(10), fileAtt(11, 700), fileAtt(12, 350), ref(13), ref(14), idle(15), asst(20),
      fileAtt(25, 9999), // after the first assistant: not a re-attachment
      boundary(30), fileAtt(31, 70), asst(40),
    ]);
    expect(meta.compactEvents).toHaveLength(2);
    expect(meta.compactEvents[0]).toMatchObject({ idle: true, reattachedFiles: 2, reattachedChars: 1050, reattachedTokens: 300, reattachedRefs: 2 });
    expect(meta.compactEvents[1]).toMatchObject({ idle: false, reattachedFiles: 1, reattachedRefs: 0 });
  });

  test("buildCompactionQuality splits idle vs mid-work and prices the next turns", () => {
    const turn = (s: number, cost: number, write = 0): TurnRecord => ({
      uuid: `u${s}`, sessionId: "s", timestamp: ts(s), isSubagent: false,
      usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: write, cache_read_input_tokens: 0 },
      cost: { inputCost: 0, outputCost: 0, cacheWriteCost: cost / 2, cacheReadCost: 0, totalCost: cost },
    } as unknown as TurnRecord);
    const meta = { compactEvents: [
      { timestamp: ts(10), trigger: "auto", preTokens: 1000, postTokens: 100, durationMs: 1, idle: true, reattachedFiles: 2, reattachedTokens: 300, reattachedRefs: 1 },
      { timestamp: ts(100), trigger: "auto", preTokens: 500, postTokens: 100, durationMs: 1 },
    ] };
    const session = { sessionId: "s", projectName: "p", turns: [turn(5, 100), turn(20, 1, 5000), turn(21, 1), turn(22, 1), turn(23, 1), turn(110, 4)], meta } as unknown as SessionRecord;
    const q = buildCompactionQuality([session]);
    expect(q.total).toBe(2);
    expect(q.idle.count).toBe(1);
    expect(q.idle.avgPostCost).toBeCloseTo(3);
    expect(q.idle.avgRebuildCost).toBeCloseTo(0.5);
    expect(q.idle.avgReattachedFiles).toBe(2);
    expect(q.midWork.avgPostCost).toBeCloseTo(4);
    expect(q.midWork.avgReattachedFiles).toBe(0);
  });
});

describe("permission-mode timeline", () => {
  test("dedupes consecutive modes and records source", async () => {
    const { meta } = await parse([
      { type: "permission-mode", permissionMode: "default", sessionId: "s" },
      { type: "user", uuid: "u1", timestamp: ts(1), permissionMode: "default", message: { content: "x" } },
      { type: "permission-mode", permissionMode: "plan", timestamp: ts(5), sessionId: "s" },
      { type: "user", uuid: "u2", timestamp: ts(6), permissionMode: "plan", message: { content: "x" } },
      { type: "attachment", uuid: "am", timestamp: ts(8), attachment: { type: "auto_mode" } },
      { type: "attachment", uuid: "am2", timestamp: ts(9), attachment: { type: "auto_mode" } },
      { type: "attachment", uuid: "cp", timestamp: ts(9), attachment: { type: "command_permissions", allowedTools: ["Bash"] } },
    ]);
    expect(meta.permissionTimeline!.map((c) => `${c.mode}/${c.source}`)).toEqual(["default/permission-mode", "plan/permission-mode", "auto/auto_mode"]);
    expect(meta.commandPermissionEvents).toBe(1);
  });

  test("mergeMeta merges and dedupes timelines", async () => {
    const a = (await parse([{ type: "permission-mode", permissionMode: "default", timestamp: ts(1) }])).meta;
    const b = (await parse([{ type: "permission-mode", permissionMode: "default", timestamp: ts(2) }, { type: "permission-mode", permissionMode: "auto", timestamp: ts(3) }])).meta;
    expect(mergeMeta(a, b).permissionTimeline!.map((c) => c.mode)).toEqual(["default", "auto"]);
  });

  test("spend attributed to the mode active at each turn", () => {
    const turn = (s: number, cost: number) => ({ uuid: `u${s}`, timestamp: ts(s), cost: { totalCost: cost } }) as unknown as TurnRecord;
    const session = { sessionId: "s", turns: [turn(1, 1), turn(11, 2), turn(21, 4)], meta: {
      permissionMode: "default",
      permissionTimeline: [{ ts: ts(0), mode: "default", source: "permission-mode" }, { ts: ts(10), mode: "auto", source: "permission-mode" }],
    } } as unknown as SessionRecord;
    const st = buildPermissionModeStats([session]);
    const by = Object.fromEntries(st.rows.map((r) => [r.mode, r]));
    expect(by.default.cost).toBe(1);
    expect(by.auto.cost).toBe(6);
    expect(by.auto.activeMs).toBe(20000);
    expect(st.totalChanges).toBe(1);
  });
});
