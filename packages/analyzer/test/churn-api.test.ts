import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile, emptyMeta } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildCodeChurn, readFileHistoryStats, isThrash } from "../src/churn.js";
import { buildApiRequestStats, modelDiffers } from "../src/api-requests.js";
import type { ScanEntry, SessionRecord, TurnRecord } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "churn-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[]) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent: false, agentId: null };
  return parseFile(entry);
}
const ts = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const CWD = "/work/proj";
let u = 0;
const userPrompt = (s: number, promptId: string) => ({ type: "user", uuid: `u${u++}`, timestamp: ts(s), cwd: CWD, promptId, message: { role: "user", content: "hi" } });
const toolUse = (s: number, id: string, name: string, input: object, msgId = `m${id}`) => ({
  type: "assistant", uuid: `a${u++}`, timestamp: ts(s), cwd: CWD, requestId: `r${id}`,
  message: { id: msgId, model: "claude-sonnet-5-5", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id, name, input }] },
});
const result = (s: number, id: string, isErr = false) => ({
  type: "user", uuid: `u${u++}`, timestamp: ts(s), cwd: CWD,
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: isErr, content: "ok" }] },
});
const edit = (file: string, o: string, nw: string) => ({ file_path: `${CWD}/${file}`, old_string: o, new_string: nw });

describe("file churn", () => {
  test("counts successful edits, prompts, exact reverts; failed edits ignored; paths relative", async () => {
    const { meta } = await parse([
      userPrompt(0, "p1"),
      toolUse(1, "t1", "Edit", edit("a.ts", "foo", "bar")), result(2, "t1"),
      toolUse(3, "t2", "Edit", edit("a.ts", "zzz", "yyy")), result(4, "t2", true),
      userPrompt(5, "p2"),
      toolUse(6, "t3", "Edit", edit("a.ts", "bar", "foo")), result(7, "t3"),
      toolUse(8, "t4", "MultiEdit", { file_path: `${CWD}/b.ts`, edits: [{ old_string: "1", new_string: "2" }, { old_string: "3", new_string: "4" }] }), result(9, "t4"),
      toolUse(10, "t5", "Write", { file_path: "/elsewhere/c.md", content: "A" }), result(11, "t5"),
      toolUse(12, "t6", "Write", { file_path: "/elsewhere/c.md", content: "B" }), result(13, "t6"),
      toolUse(14, "t7", "Write", { file_path: "/elsewhere/c.md", content: "A" }), result(15, "t7"),
      { type: "file-history-snapshot", messageId: "x", snapshot: { messageId: "x", trackedFileBackups: { "a.ts": { backupFileName: "abc@v1", version: 1 }, "b.ts": { backupFileName: null, version: 1 } }, timestamp: ts(1) }, isSnapshotUpdate: false },
      { type: "file-history-snapshot", messageId: "y", snapshot: { messageId: "y", trackedFileBackups: { "a.ts": { backupFileName: "abc@v2", version: 2 } }, timestamp: ts(8) }, isSnapshotUpdate: false },
    ]);
    const by = Object.fromEntries(meta.fileChurn!.map((e) => [e.path, e]));
    expect(by["a.ts"]).toMatchObject({ edits: 2, prompts: ["p1", "p2"], snapshots: 2, reverts: 1 });
    expect(by["b.ts"]).toMatchObject({ edits: 1, snapshots: 0, reverts: 0 });
    expect(by["/elsewhere/c.md"]).toMatchObject({ edits: 3, reverts: 1 });
    expect(JSON.stringify(meta.fileChurn)).not.toContain("foo");
  });

  test("mergeMeta sums, and buildCodeChurn joins prompt cost", async () => {
    const { meta } = await parse([
      userPrompt(0, "p1"), toolUse(1, "t1", "Edit", edit("a.ts", "x", "y")), result(2, "t1"),
    ]);
    const merged = mergeMeta(meta, meta);
    expect(merged.fileChurn![0]).toMatchObject({ path: "a.ts", edits: 2, prompts: ["p1"] });
    const turn = { promptId: "p1", cost: { totalCost: 0.5 } } as unknown as TurnRecord;
    const session = { sessionId: "s", projectKey: "proj", projectName: "proj", lastTimestamp: new Date().toISOString(), turns: [turn], meta: merged } as unknown as SessionRecord;
    const c = buildCodeChurn([session]);
    expect(c.rows[0]).toMatchObject({ path: "a.ts", edits: 2, cost: 0.5 });
    expect(isThrash({ edits: 5, prompts: ["a", "b", "c"], reverts: 0 })).toBe(true);
    expect(isThrash({ edits: 5, prompts: ["a"], reverts: 0 })).toBe(false);
  });

  test("readFileHistoryStats lists structure only", () => {
    const fh = join(dir, "fh"); mkdirSync(join(fh, "sess1"), { recursive: true });
    writeFileSync(join(fh, "sess1", "abc123@v1"), "12345"); writeFileSync(join(fh, "sess1", "abc123@v2"), "1234567"); writeFileSync(join(fh, "sess1", "weird"), "x");
    const s = readFileHistoryStats(fh);
    expect(s).toMatchObject({ exists: true, sessionDirs: 1, backupFiles: 3, totalBytes: 13, unrecognised: 1, byVersion: { v1: 1, v2: 1 } });
    expect(readFileHistoryStats(join(dir, "nope")).exists).toBe(false);
  });
});

describe("api requests", () => {
  const req = (s: number, model: string, shapeHash = "h1", extra: object = {}) => ({
    type: "api-request", id: `q${u++}`, sessionId: "sess", timestamp: ts(s), querySource: "repl_main_thread", shapeHash,
    params: { model, betas: ["b1", "b2"], max_tokens: 1000, thinking: { type: "adaptive" }, context_management: { edits: [{}] }, output_config: { effort: "medium" } }, ...extra,
  });
  const shape = { type: "api-request-shape", shapeHash: "h1", shape: { system: [{ type: "text", text: "abcd" }, { type: "text", text: "ef" }], tools: [{ name: "A", description: "xxxx", input_schema: { type: "object" } }, { name: "B", description: "yy", input_schema: {} }] } };
  const turn = (s: number, id: string, model: string) => ({ ...toolUse(s, id, "Read", {}), message: { id: `m${id}`, model, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "x" }] } });

  test("aggregates request params, shape sizes, routes and model mismatches", async () => {
    const { meta } = await parse([
      shape,
      { type: "api-request-route", sessionId: "sess", provider: "anthropic", credential: "login" },
      req(1, "claude-opus-4-5"), turn(2, "a", "claude-opus-4-5-20251101"),
      req(3, "claude-opus-4-5"), turn(4, "b", "claude-sonnet-4-5"),
      req(5, "claude-opus-4-5", "unknown-shape"),
    ]);
    const r = meta.apiRequests!;
    expect(r).toMatchObject({ count: 3, routeCount: 1, routes: { "anthropic/login": 1 }, byModel: { "claude-opus-4-5": 3 }, byEffort: { medium: 3 }, byThinking: { adaptive: 3 }, byBeta: { b1: 3, b2: 3 }, withContextEdits: 3 });
    expect(r).toMatchObject({ shapedRequests: 2, toolCountSum: 4, toolCountMax: 2, systemCharsMax: 6, maxTokensMax: 1000, compared: 2, mismatches: { "claude-opus-4-5 -> claude-sonnet-4-5": 1 } });
    const session = { sessionId: "s", projectKey: "p", projectName: "p", lastTimestamp: new Date().toISOString(), turns: [], meta } as unknown as SessionRecord;
    const stats = buildApiRequestStats([session, { ...session, meta: emptyMeta() } as SessionRecord]);
    expect(stats).toMatchObject({ sessionsWithRequests: 1, requests: 3, mismatchCount: 1, avgToolCount: 2, avgMaxTokens: 1000 });
    expect(mergeMeta(meta, meta).apiRequests!.count).toBe(6);
  });

  test("modelDiffers tolerates date suffixes and context tags", () => {
    expect(modelDiffers("claude-opus-4-5", "claude-opus-4-5-20251101")).toBe(false);
    expect(modelDiffers("claude-opus-4-5[1m]", "claude-opus-4-5")).toBe(false);
    expect(modelDiffers("claude-opus-4-5", "claude-sonnet-4-5")).toBe(true);
  });
});

describe("modelDiffers on hostile input (code scanning #4)", () => {
  test("linear on many '['", () => {
    const t0 = Date.now();
    modelDiffers("[".repeat(200_000), "claude-opus-4-5");
    expect(Date.now() - t0).toBeLessThan(200);
    expect(modelDiffers("claude-opus-4-5[1m]", "claude-opus-4-5-20251101")).toBe(false);
  });
});
