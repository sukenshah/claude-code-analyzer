import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile } from "../src/parser.js";
import { mergeFileChurn, absPath } from "../src/churn.js";
import { buildCompactionQuality } from "../src/analytics.js";
import { readLiveSessions, isPidAlive } from "../src/live-sessions.js";
import type { ScanEntry, SessionRecord, TurnRecord } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "p3fix-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[], over: Partial<ScanEntry> = {}) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return parseFile({ sessionId: "sess", projectKey: "proj", filePath, isSubagent: false, agentId: null, ...over });
}
const ts = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
let u = 0;
const tu = (s: number, cwd: string, id: string, file: string) => ({
  type: "assistant", uuid: `a${u++}`, timestamp: ts(s), cwd, requestId: `r${id}`,
  message: { id: `m${id}`, model: "claude-sonnet-5-5", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id, name: "Edit", input: { file_path: file, old_string: id, new_string: id + "x" } }] },
});
const res = (s: number, cwd: string, id: string) => ({ type: "user", uuid: `u${u++}`, timestamp: ts(s), cwd, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });

describe("F.13 churn keyed by absolute path", () => {
  test("same file edited before and after a cd is one entry, relative to the first cwd", async () => {
    const { meta } = await parse([
      { type: "user", uuid: "u0", timestamp: ts(0), cwd: "/w/proj", message: { content: "x" } },
      tu(1, "/w/proj", "t1", "/w/proj/src/a.ts"), res(2, "/w/proj", "t1"),
      tu(3, "/w/proj/pkg/x", "t2", "src/a.ts"), res(4, "/w/proj/pkg/x", "t2"), // relative path under the new cwd
      tu(5, "/w/proj/pkg/x", "t3", "/w/proj/pkg/x/src/a.ts"), res(6, "/w/proj/pkg/x", "t3"),
      tu(7, "/w/proj/pkg/x", "t4", "/elsewhere/z.md"), res(8, "/w/proj/pkg/x", "t4"),
    ]);
    const byPath = Object.fromEntries(meta.fileChurn!.map((e) => [e.path, e]));
    expect(byPath["pkg/x/src/a.ts"]!.edits).toBe(2);
    expect(byPath["src/a.ts"]!.edits).toBe(1);
    expect(byPath["/elsewhere/z.md"]!.edits).toBe(1);
    expect(meta.fileChurn).toHaveLength(3);
  });
  test("snapshot before the first cwd line and after a cd map to the same key", async () => {
    const snap = (v: number, p: string) => ({ type: "file-history-snapshot", messageId: `s${v}`, snapshot: { trackedFileBackups: { [p]: { backupFileName: `h@v${v}`, version: v } } }, isSnapshotUpdate: false });
    const { meta } = await parse([
      snap(1, "/w/proj/a.ts"),
      { type: "user", uuid: "u0", timestamp: ts(0), cwd: "/w/proj", message: { content: "x" } },
      tu(1, "/w/proj", "t1", "/w/proj/a.ts"), res(2, "/w/proj", "t1"),
      { type: "user", uuid: "u1", timestamp: ts(3), cwd: "/w/proj/sub", message: { content: "x" } },
      snap(2, "../a.ts"),
    ]);
    expect(meta.fileChurn).toHaveLength(1);
    expect(meta.fileChurn![0]).toMatchObject({ path: "a.ts", edits: 1, snapshots: 2 });
  });
  test("absPath and mergeFileChurn normalise", () => {
    expect(absPath("src/a.ts", "/w")).toBe("/w/src/a.ts");
    expect(absPath("/w/./a.ts", "/x")).toBe("/w/a.ts");
    const e = (path: string) => ({ path, edits: 1, prompts: [], snapshots: 0, reverts: 0 });
    expect(mergeFileChurn([e("src/a.ts")], [e("src//a.ts")])).toHaveLength(1);
  });
});

describe("F.14 permission timeline is main thread only", () => {
  test("subagent file contributes nothing", async () => {
    const lines = [
      { type: "permission-mode", permissionMode: "plan", timestamp: ts(1) },
      { type: "user", uuid: "u1", timestamp: ts(2), permissionMode: "plan", message: { content: "x" } },
      { type: "attachment", uuid: "am", timestamp: ts(3), attachment: { type: "auto_mode" } },
    ];
    expect((await parse(lines, { isSubagent: true, agentId: "ag1" })).meta.permissionTimeline).toEqual([]);
    expect((await parse(lines)).meta.permissionTimeline!.map((c) => c.mode)).toEqual(["plan", "auto"]);
  });
});

describe("F.15 compaction window and thread", () => {
  const boundary = (s: number) => ({ type: "system", subtype: "compact_boundary", uuid: `b${s}`, timestamp: ts(s), compactMetadata: { trigger: "auto", preTokens: 1000, postTokens: 100, durationMs: 5 } });
  const fileAtt = (s: number) => ({ type: "attachment", uuid: `f${s}`, timestamp: ts(s), attachment: { type: "file", filename: "a", content: { type: "text", file: { filePath: "a", content: "xxxx" } } } });
  test("window closes at the next user prompt, tool results and meta lines do not close it", async () => {
    const { meta } = await parse([
      boundary(1),
      { type: "user", uuid: "cs", timestamp: ts(1), isCompactSummary: true, promptId: "pc", message: { content: "summary" } }, // does not close the window
      fileAtt(2),
      { type: "user", uuid: "m", timestamp: ts(3), isMeta: true, message: { content: "meta" } },
      fileAtt(4),
      { type: "user", uuid: "p", timestamp: ts(5), promptId: "p1", message: { content: "look at @file" } },
      fileAtt(6), // @-mention: not a re-attachment
    ]);
    expect(meta.compactEvents[0]!.reattachedFiles).toBe(2);
  });
  test("compaction events are tagged with thread", async () => {
    const { meta } = await parse([boundary(1)], { isSubagent: true, agentId: "ag1" });
    expect(meta.compactEvents[0]).toMatchObject({ isSubagent: true, agentId: "ag1" });
  });
  test("quality costs subagent compactions against that agent's turns; unknown agent excluded", () => {
    const turn = (s: number, cost: number, sub: string | null): TurnRecord => ({
      uuid: `t${s}${sub}`, sessionId: "s", timestamp: ts(s), isSubagent: !!sub, agentId: sub,
      usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      cost: { cacheWriteCost: 0, totalCost: cost },
    } as unknown as TurnRecord);
    const ev = (t: number, extra: object) => ({ timestamp: ts(t), trigger: "auto", preTokens: 10, postTokens: 1, durationMs: 1, ...extra });
    const session = { sessionId: "s", projectName: "p", turns: [turn(11, 100, null), turn(12, 2, "ag1"), turn(13, 3, "ag1")], meta: {
      compactEvents: [ev(10, { isSubagent: true, agentId: "ag1" }), ev(10, { isSubagent: true, agentId: null })],
    } } as unknown as SessionRecord;
    const q = buildCompactionQuality([session]);
    expect(q.total).toBe(1);
    expect(q.excludedSubagent).toBe(1);
    expect(q.all.avgPostCost).toBeCloseTo(5);
  });
});

describe("F.16 live sessions", () => {
  test("isPidAlive rejects 0, negatives, non-integers", () => {
    for (const p of [0, -1, 1.5, NaN]) expect(isPidAlive(p)).toBe(false);
    expect(isPidAlive(process.pid)).toBe(true);
  });
  test("registry files with pid <= 0 are skipped; alive-but-old entries are stale unless JSONL is fresh", () => {
    const d = mkdtempSync(join(dir, "reg-"));
    writeFileSync(join(d, "0.json"), JSON.stringify({ pid: 0, sessionId: "zero" }));
    writeFileSync(join(d, "1.json"), JSON.stringify({ pid: -1, sessionId: "neg" }));
    const old = Date.now() - 10 * 3600_000;
    writeFileSync(join(d, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: "old", startedAt: old, updatedAt: old, status: "idle" }));
    const now = Date.now();
    let r = readLiveSessions(d, { now, jsonlMtimeMs: () => old });
    expect(r.map((e) => e.sessionId)).toEqual(["old"]);
    expect(r[0]).toMatchObject({ state: "stale", alive: false });
    r = readLiveSessions(d, { now, jsonlMtimeMs: () => now - 1000 });
    expect(r[0]).toMatchObject({ state: "alive", alive: true });
    utimesSync(join(d, `${process.pid}.json`), new Date(), new Date());
  });
});
