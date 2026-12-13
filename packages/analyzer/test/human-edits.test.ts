import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildHumanEdits, mergeHumanEdits } from "../src/churn.js";
import type { ScanEntry, SessionRecord, FileChurnEntry, HumanEditEntry } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "humanedits-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[]) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent: false, agentId: null };
  return parseFile(entry);
}
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const edited = (filename: string, ts: string) => ({ type: "attachment", uuid: `e-${ts}`, timestamp: ts, cwd: "/w/proj", attachment: { type: "edited_text_file", filename, snippet: "SECRET TEXT", rereadEntry: { timestamp: 1, contentHash: "h", contentLength: 3 } } });
const editCall = (id: string, path: string, ts: string) => ({
  type: "assistant", uuid: `a-${id}`, timestamp: ts, cwd: "/w/proj",
  message: { id: `m-${id}`, model: "claude-sonnet-5-5", usage, content: [{ type: "tool_use", id, name: "Edit", input: { file_path: path, old_string: "a", new_string: "b" } }] },
});
const editResult = (id: string, ts: string) => ({ type: "user", uuid: `r-${id}`, timestamp: ts, cwd: "/w/proj", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });

describe("parseFile humanEdits", () => {
  test("counts per path, relativises, keeps no snippet; churn records edit timestamps", async () => {
    const { meta } = await parse([
      editCall("t1", "/w/proj/src/a.ts", "2026-01-01T00:00:01.000Z"), editResult("t1", "2026-01-01T00:00:02.000Z"),
      edited("/w/proj/src/a.ts", "2026-01-01T00:10:00.000Z"),
      edited("/w/proj/src/a.ts", "2026-01-01T00:20:00.000Z"),
      edited("/elsewhere/notes.md", "2026-01-01T00:30:00.000Z"),
    ]);
    expect(meta.humanEdits).toEqual([
      { path: "src/a.ts", count: 2, shellCount: 0, outsideCount: 2, firstTs: "2026-01-01T00:10:00.000Z", lastTs: "2026-01-01T00:20:00.000Z", firstOutsideTs: "2026-01-01T00:10:00.000Z" },
      { path: "/elsewhere/notes.md", count: 1, shellCount: 0, outsideCount: 1, firstTs: "2026-01-01T00:30:00.000Z", lastTs: "2026-01-01T00:30:00.000Z", firstOutsideTs: "2026-01-01T00:30:00.000Z" },
    ]);
    expect(JSON.stringify(meta)).not.toContain("SECRET TEXT");
    expect(meta.fileChurn![0]).toMatchObject({ path: "src/a.ts", edits: 1, editTs: ["2026-01-01T00:00:02.000Z"] });
  });

  test("mergeHumanEdits / mergeMeta combine", async () => {
    const a: HumanEditEntry = { path: "x", count: 1, shellCount: 1, outsideCount: 0, firstTs: "2026-01-01T00:05:00.000Z", lastTs: "2026-01-01T00:05:00.000Z", firstOutsideTs: "" };
    const b: HumanEditEntry = { path: "x", count: 2, shellCount: 0, outsideCount: 2, firstTs: "2026-01-01T00:01:00.000Z", lastTs: "2026-01-01T00:09:00.000Z", firstOutsideTs: "2026-01-01T00:01:00.000Z" };
    expect(mergeHumanEdits([a], [b])).toEqual([{ path: "x", count: 3, shellCount: 1, outsideCount: 2, firstTs: "2026-01-01T00:01:00.000Z", lastTs: "2026-01-01T00:09:00.000Z", firstOutsideTs: "2026-01-01T00:01:00.000Z" }]);
    const m1 = await parse([edited("/w/proj/x", "2026-01-01T00:05:00.000Z")]);
    const m2 = await parse([edited("/w/proj/x", "2026-01-01T00:06:00.000Z")]);
    expect(mergeMeta(m1.meta, m2.meta).humanEdits![0]!.count).toBe(2);
  });
});

function churn(path: string, editTs: string[]): FileChurnEntry { return { path, edits: editTs.length, prompts: [], snapshots: 0, reverts: 0, editTs }; }
function session(id: string, fileChurn: FileChurnEntry[], humanEdits: HumanEditEntry[], project = "p"): SessionRecord {
  return { sessionId: id, projectKey: project, projectName: project, firstTimestamp: "2026-01-01T00:00:00.000Z", lastTimestamp: "2026-01-01T01:00:00.000Z", turns: [], totals: {}, totalCost: 0, meta: { fileChurn, humanEdits } } as unknown as SessionRecord;
}
const he = (path: string, firstTs: string, count = 1, shell = 0): HumanEditEntry => ({ path, count: count + shell, shellCount: shell, outsideCount: count, firstTs, lastTs: firstTs, firstOutsideTs: count > 0 ? firstTs : "" });

describe("shell attribution", () => {
  const read = (id: string, path: string, ts: string) => ({
    type: "assistant", uuid: `a-${id}`, timestamp: ts, cwd: "/w/proj",
    message: { id: `m-${id}`, model: "claude-sonnet-5-5", usage, content: [{ type: "tool_use", id, name: "Read", input: { file_path: path } }] },
  });
  const bash = (id: string, command: string, ts: string) => ({
    type: "assistant", uuid: `a-${id}`, timestamp: ts, cwd: "/w/proj",
    message: { id: `m-${id}`, model: "claude-sonnet-5-5", usage, content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
  });

  test("Edit -> Bash sed -i -> edited_text_file is shell, not a touch-up; a later genuine edit is outside", async () => {
    const { meta } = await parse([
      editCall("e1", "/w/proj/src/a.ts", "2026-01-01T00:00:01.000Z"), editResult("e1", "2026-01-01T00:00:02.000Z"),
      bash("b1", "sed -i '' 's/a/b/' src/a.ts && echo SECRETCMD", "2026-01-01T00:05:00.000Z"),
      edited("/w/proj/src/a.ts", "2026-01-01T00:05:30.000Z"),
      read("r1", "/w/proj/src/a.ts", "2026-01-01T00:06:00.000Z"),
      edited("/w/proj/src/a.ts", "2026-01-01T01:00:00.000Z"),
    ]);
    expect(meta.humanEdits).toHaveLength(1);
    expect(meta.humanEdits![0]).toMatchObject({ count: 2, shellCount: 1, outsideCount: 1, firstOutsideTs: "2026-01-01T01:00:00.000Z" });
    expect(JSON.stringify(meta)).not.toContain("SECRETCMD");
    const s = session("s", [churn("src/a.ts", ["2026-01-01T00:00:02.000Z"])], meta.humanEdits!);
    const r = buildHumanEdits([s]);
    expect(r).toMatchObject({ totalEdits: 1, shellEdits: 1, touchedUpFiles: 1 });
    // Only the shell change: no outside edit, no touch-up.
    const onlyShell = buildHumanEdits([session("s", [churn("src/a.ts", ["2026-01-01T00:00:02.000Z"])], [{ ...meta.humanEdits![0]!, count: 1, outsideCount: 0, firstOutsideTs: "" }])]);
    expect(onlyShell).toMatchObject({ totalEdits: 0, shellEdits: 1, touchedUpFiles: 0, files: 0, shellFiles: 1, sessionsWithEdits: 0 });
    expect(onlyShell.rows[0]).toMatchObject({ userEdits: 0, shellEdits: 1, touchedUp: false });
  });

  test("any same-thread Bash within 120 s is the fallback; older unrelated Bash is not", async () => {
    const { meta } = await parse([
      bash("b1", "git checkout -- .", "2026-01-01T00:00:00.000Z"),
      edited("/w/proj/x.ts", "2026-01-01T00:01:00.000Z"),
      edited("/w/proj/y.ts", "2026-01-01T00:10:00.000Z"),
    ]);
    const by = Object.fromEntries(meta.humanEdits!.map((h) => [h.path, h]));
    expect(by["x.ts"]).toMatchObject({ shellCount: 1, outsideCount: 0 });
    expect(by["y.ts"]).toMatchObject({ shellCount: 0, outsideCount: 1 });
  });

  test("a Bash mention before Claude last read the file does not explain a later change", async () => {
    const { meta } = await parse([
      bash("b1", "prettier --write a.ts", "2026-01-01T00:00:00.000Z"),
      read("r1", "/w/proj/a.ts", "2026-01-01T00:30:00.000Z"),
      edited("/w/proj/a.ts", "2026-01-01T00:40:00.000Z"),
    ]);
    expect(meta.humanEdits![0]).toMatchObject({ shellCount: 0, outsideCount: 1 });
  });
});

describe("buildHumanEdits", () => {
  test("touch-up share and time-to-touch-up", () => {
    const s = session("s1", [churn("a.ts", ["2026-01-01T00:00:00.000Z", "2026-01-01T00:10:00.000Z"]), churn("b.ts", ["2026-01-01T00:00:00.000Z"]), churn("c.ts", ["2026-01-01T00:00:00.000Z"])], [
      he("a.ts", "2026-01-01T00:15:00.000Z", 2),   // 5 min after last Claude edit
      he("b.ts", "2026-01-01T00:30:00.000Z"),      // 30 min
      he("own.ts", "2026-01-01T00:40:00.000Z"),    // Claude never edited it
    ]);
    const r = buildHumanEdits([s]);
    expect(r).toMatchObject({ sessionsWithEdits: 1, files: 3, totalEdits: 4, shellEdits: 0, claudeEditedFiles: 3, touchedUpFiles: 2, datedFiles: 2 });
    expect(r.touchedUpPct).toBeCloseTo(2 / 3);
    expect(r.medianMinutes).toBe(30);
    const a = r.rows.find((x) => x.path === "a.ts")!;
    expect(a).toMatchObject({ touchedUp: true, minutesAfterClaude: 5, userEdits: 2, claudeEdits: 2 });
    expect(r.rows.find((x) => x.path === "own.ts")).toMatchObject({ touchedUp: false, claudeEdits: 0 });
  });

  test("user edit before Claude's edit is not a touch-up; undated Claude edits count without minutes; filters", () => {
    const early = session("s1", [churn("a.ts", ["2026-01-01T00:30:00.000Z"])], [he("a.ts", "2026-01-01T00:10:00.000Z")]);
    expect(buildHumanEdits([early]).touchedUpFiles).toBe(0);
    const undated = session("s2", [{ path: "a.ts", edits: 3, prompts: [], snapshots: 0, reverts: 0 }], [he("a.ts", "2026-01-01T00:10:00.000Z")]);
    const r = buildHumanEdits([undated]);
    expect(r.touchedUpFiles).toBe(1);
    expect(r.medianMinutes).toBeNull();
    expect(buildHumanEdits([undated], { project: "none" }).sessionsInScope).toBe(0);
  });
});
