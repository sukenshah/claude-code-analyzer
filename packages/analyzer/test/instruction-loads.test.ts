import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildInstructionLoadAnalytics } from "../src/instruction-loads.js";
import { CHARS_PER_TOKEN } from "../src/claude-md.js";
import type { ScanEntry, SessionRecord, ProjectRecord } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "instr-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[], isSubagent = false) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent, agentId: isSubagent ? "agent-1" : null };
  return parseFile(entry);
}

const CWD = "/work/proj";
const instr = (files: Array<{ path: string; type: string; chars: number }>, ts: string, extra: object = {}) => ({
  type: "attachment", uuid: `i-${ts}`, timestamp: ts, cwd: CWD,
  attachment: { type: "instructions", files: files.map((f) => ({ path: f.path, type: f.type, content: "x".repeat(f.chars) })), ...extra },
});
const nested = (path: string, chars: number, ts: string) => ({
  type: "attachment", uuid: `n-${ts}`, timestamp: ts, cwd: CWD,
  attachment: { type: "nested_memory", path, displayPath: "d", content: { type: "nested_memory", path, content: "y".repeat(chars), contentDiffersFromDisk: false } },
});

describe("parseFile instructionLoads", () => {
  test("classifies kind/scope/trigger, sizes, and dedupes repeats with counts", async () => {
    const { meta } = await parse([
      instr([
        { path: `${CWD}/CLAUDE.md`, type: "Project", chars: 700 },
        { path: "/work/CLAUDE.md", type: "Project", chars: 350 },
        { path: "/home/u/.claude/projects/k/memory/MEMORY.md", type: "AutoMem", chars: 70 },
      ], "2026-01-01T00:00:00.000Z"),
      nested(`${CWD}/sub/CLAUDE.md`, 1050, "2026-01-01T00:01:00.000Z"),
      nested(`${CWD}/sub/CLAUDE.md`, 1050, "2026-01-01T00:02:00.000Z"),
      instr([{ path: "/home/u/.claude/projects/k/memory/MEMORY.md", type: "AutoMem", chars: 140 }], "2026-01-01T00:03:00.000Z", { reason: "compaction" }),
    ]);
    const loads = meta.instructionLoads!;
    const by = (p: string, t: string) => loads.find((l) => l.path.endsWith(p) && l.trigger === t)!;
    expect(by(`${CWD}/CLAUDE.md`, "initial")).toMatchObject({ kind: "CLAUDE.md", scope: "project", chars: 700, tokens: Math.round(700 / CHARS_PER_TOKEN), isSubagent: false, count: 1 });
    expect(by("/work/CLAUDE.md", "initial").scope).toBe("ancestor");
    expect(by("MEMORY.md", "initial")).toMatchObject({ kind: "memory", scope: "memory" });
    expect(by("MEMORY.md", "compaction").chars).toBe(140);
    expect(by("sub/CLAUDE.md", "nested")).toMatchObject({ scope: "nested", count: 2, chars: 1050, tokens: 300 });
    expect(loads.length).toBe(5);
  });

  test("subagent file marks isSubagent; mergeMeta combines same loads", async () => {
    const main = await parse([instr([{ path: `${CWD}/CLAUDE.md`, type: "Project", chars: 350 }], "2026-01-01T00:00:00.000Z")]);
    const sub = await parse([instr([{ path: `${CWD}/CLAUDE.md`, type: "Project", chars: 350 }], "2026-01-01T00:00:05.000Z")], true);
    expect(sub.meta.instructionLoads![0].isSubagent).toBe(true);
    const merged = mergeMeta(main.meta, sub.meta).instructionLoads!;
    expect(merged.length).toBe(2);
    const again = mergeMeta(main.meta, main.meta).instructionLoads!;
    expect(again.length).toBe(1);
    expect(again[0].count).toBe(2);
  });

  test("ignores malformed attachments", async () => {
    const { meta } = await parse([
      { type: "attachment", timestamp: "2026-01-01T00:00:00.000Z", attachment: { type: "instructions" } },
      { type: "attachment", timestamp: "2026-01-01T00:00:01.000Z", attachment: { type: "nested_memory" } },
    ]);
    expect(meta.instructionLoads).toEqual([]);
  });
});

describe("buildInstructionLoadAnalytics", () => {
  async function session(id: string, lines: unknown[]): Promise<SessionRecord> {
    const { meta } = await parse(lines);
    return { sessionId: id, meta } as unknown as SessionRecord;
  }

  test("per-file rows, per-session totals and estimate-vs-actual delta", async () => {
    const s1 = await session("s1", [
      instr([{ path: `${CWD}/CLAUDE.md`, type: "Project", chars: 700 }], "2026-01-01T00:00:00.000Z"),
      nested(`${CWD}/sub/CLAUDE.md`, 350, "2026-01-01T00:01:00.000Z"),
    ]);
    const s2 = await session("s2", [instr([{ path: `${CWD}/CLAUDE.md`, type: "Project", chars: 700 }], "2026-01-02T00:00:00.000Z")]);
    const s3 = await session("s3", []);
    const project = {
      projectKey: "k", projectName: "proj", projectPath: CWD, sessions: [s1, s2, s3],
      claudeMd: { files: [], totalEstimatedTokens: 500, totalPerSessionCostUsd: 0 },
    } as unknown as ProjectRecord;
    const r = buildInstructionLoadAnalytics([project]);
    const p = r.projects[0];
    expect(p.sessionsWithLoads).toBe(2);
    expect(p.hasLogs).toBe(true);
    const root = p.files.find((f) => f.relDir === ".")!;
    expect(root).toMatchObject({ basename: "CLAUDE.md", sessions: 2, avgTokens: 200, nestedLoads: 0 });
    const sub = p.files.find((f) => f.relDir === "sub")!;
    expect(sub).toMatchObject({ sessions: 1, nestedLoads: 1, scope: "nested", avgTokens: 100 });
    // s1: 200+100, s2: 200 -> avg 250
    expect(p.avgSessionClaudeMdTokens).toBe(250);
    expect(p.deltaTokens).toBe(-250);
    expect(p.deltaPct).toBe(-50);
    expect(r.totals.byTrigger).toEqual({ initial: 2, nested: 1 });
    expect(r.totals.byKind["CLAUDE.md"]).toBe(3);
  });

  test("no logs: falls back to the disk estimate with null delta", async () => {
    const s = await session("s", []);
    const project = { projectKey: "k", projectName: "p", projectPath: CWD, sessions: [s], claudeMd: { files: [], totalEstimatedTokens: 900, totalPerSessionCostUsd: 0 } } as unknown as ProjectRecord;
    const p = buildInstructionLoadAnalytics([project]).projects[0];
    expect(p.hasLogs).toBe(false);
    expect(p.estimatedTokens).toBe(900);
    expect(p.deltaTokens).toBeNull();
  });
});

describe("reloads across triggers", () => {
  test("actual tokens take max per path; reloads reported separately", async () => {
    const { meta } = await parse([
      instr([{ path: `${CWD}/CLAUDE.md`, type: "Project", chars: 700 }], "2026-01-01T00:00:00.000Z"),
      instr([{ path: `${CWD}/CLAUDE.md`, type: "Project", chars: 700 }], "2026-01-01T01:00:00.000Z", { reason: "compaction" }),
      instr([{ path: `${CWD}/CLAUDE.md`, type: "Project", chars: 700 }], "2026-01-01T02:00:00.000Z", { reason: "session_start" }),
    ]);
    expect(meta.instructionLoads!.length).toBeGreaterThan(1);
    const s = { sessionId: "s", meta } as unknown as SessionRecord;
    const project = { projectKey: "k", projectName: "p", projectPath: CWD, sessions: [s], claudeMd: { files: [], totalEstimatedTokens: 200, totalPerSessionCostUsd: 0 } } as unknown as ProjectRecord;
    const p = buildInstructionLoadAnalytics([project]).projects[0];
    const per = Math.round(700 / CHARS_PER_TOKEN);
    expect(p.avgSessionClaudeMdTokens).toBe(per);
    expect(p.avgSessionTokens).toBe(per);
    expect(p.avgSessionClaudeMdReinjectedTokens).toBe(per * (meta.instructionLoads!.length - 1));
  });
});
