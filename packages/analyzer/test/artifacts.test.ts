import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildArtifactAnalytics } from "../src/artifacts.js";
import type { ScanEntry, SessionRecord, TurnRecord } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "artifacts-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[]) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent: false, agentId: null };
  return parseFile(entry);
}

const SLUG = "11111111-2222-3333-4444-555555555555";
const URL_ = "https://claude.ai/artifact/AbCdEf123456";
const usage = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const userLine = (promptId: string, ts: string) => ({ type: "user", uuid: `u-${promptId}`, promptId, timestamp: ts, message: { role: "user", content: "hi" } });
const toolUse = (id: string, name: string, input: unknown, ts: string) => ({
  type: "assistant", uuid: `a-${id}`, timestamp: ts,
  message: { id: `m-${id}`, model: "claude-sonnet-5-5", usage, content: [{ type: "tool_use", id, name, input }] },
});
const result = (id: string, text: string, ts: string, isError = false) => ({
  type: "user", uuid: `r-${id}`, timestamp: ts,
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: [{ type: "text", text }] }] },
});
const resText = (slug: string) => JSON.stringify({ slug, url: URL_, version: "v1" }) + " trailing prose";

describe("parseFile artifacts", () => {
  test("publish, edit, create, failed call, frame-link, title monitor", async () => {
    const { meta } = await parse([
      userLine("p1", "2026-01-01T00:00:00.000Z"),
      toolUse("t1", "mcp__claude-artifacts__create_from_type", { slug: "some-type", title: "Doc" }, "2026-01-01T00:00:01.000Z"),
      result("t1", resText(SLUG), "2026-01-01T00:00:02.000Z"),
      userLine("p2", "2026-01-01T00:01:00.000Z"),
      toolUse("t2", "mcp__claude-artifacts__publish_files", { slug: SLUG, files: [] }, "2026-01-01T00:01:01.000Z"),
      result("t2", resText(SLUG), "2026-01-01T00:01:02.000Z"),
      toolUse("t3", "mcp__claude-artifacts__edit_version", { slug: SLUG, edits: [] }, "2026-01-01T00:01:03.000Z"),
      result("t3", resText(SLUG), "2026-01-01T00:01:04.000Z"),
      toolUse("t4", "mcp__claude-artifacts__edit_version", { slug: SLUG, edits: [] }, "2026-01-01T00:01:05.000Z"),
      result("t4", "conflict", "2026-01-01T00:01:06.000Z", true),
      { type: "frame-link", sessionId: "sess", frameUrl: URL_, title: "Framed", artifactCount: 1, timestamp: "2026-01-01T00:02:00.000Z" },
      { type: "frame-link", sessionId: "sess", artifactCount: 0, timestamp: "2026-01-01T00:02:30.000Z" },
      { type: "artifact-comment-monitor", sessionId: "sess", artifacts: { [SLUG]: { state: "x", title: "Monitor Title" } } },
    ]);
    const arts = meta.artifacts!;
    const a = arts.find((x) => x.slug === SLUG)!;
    expect(a.versions).toBe(3);
    expect(a.actions).toEqual({ create: 1, publish: 1, edit: 1, frame: 1 });
    expect(a.promptIds).toEqual(["p1", "p2"]);
    expect(a.title).toBe("Doc");
    expect(a.url).toBe(URL_);
    // frame-link carries the short URL id; it folds into the UUID entry through the shared URL.
    expect(a.actions.frame).toBe(1);
    expect(arts).toHaveLength(1);
  });

  test("Artifact tool open and frame-link without results key by short id", async () => {
    const { meta } = await parse([
      userLine("p1", "2026-01-01T00:00:00.000Z"),
      toolUse("t1", "Artifact", { url: URL_, file_path: "/x/index.html" }, "2026-01-01T00:00:01.000Z"),
    ]);
    expect(meta.artifacts).toHaveLength(1);
    expect(meta.artifacts![0]).toMatchObject({ slug: "AbCdEf123456", versions: 0, actions: { open: 1 }, promptIds: ["p1"] });
  });

  test("no artifact records yields empty list", async () => {
    const { meta } = await parse([userLine("p1", "2026-01-01T00:00:00.000Z")]);
    expect(meta.artifacts).toEqual([]);
  });
});

describe("mergeMeta artifacts", () => {
  test("merges by slug and by url", async () => {
    const x = (await parse([
      userLine("p1", "2026-01-01T00:00:00.000Z"),
      toolUse("t1", "mcp__claude-artifacts__publish_files", { slug: SLUG }, "2026-01-01T00:00:01.000Z"),
      result("t1", resText(SLUG), "2026-01-01T00:00:02.000Z"),
    ])).meta;
    const y = (await parse([
      userLine("p9", "2026-01-02T00:00:00.000Z"),
      toolUse("t1", "Artifact", { url: URL_ }, "2026-01-02T00:00:01.000Z"),
      toolUse("t2", "mcp__claude-artifacts__edit_version", { slug: SLUG }, "2026-01-02T00:00:02.000Z"),
      result("t2", resText(SLUG), "2026-01-02T00:00:03.000Z"),
    ])).meta;
    const m = mergeMeta(x, y).artifacts!;
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ slug: SLUG, versions: 2, actions: { publish: 1, edit: 1, open: 1 }, promptIds: ["p1", "p9"] });
  });
});

function turn(promptId: string, cost: number, uuid: string): TurnRecord {
  return {
    uuid, promptId, model: "claude-sonnet-5-5", timestamp: "2026-01-01T00:00:00.000Z",
    cost: { totalCost: cost },
  } as unknown as TurnRecord;
}
function session(id: string, turns: TurnRecord[], artifacts: unknown[]): SessionRecord {
  return {
    sessionId: id, projectKey: "proj", projectName: "proj", firstTimestamp: "2026-01-01T00:00:00.000Z", lastTimestamp: "2026-01-01T00:00:00.000Z",
    turns, meta: { artifacts }, totalCost: 0, totals: {}, hasSubagents: false, subagentCount: 0,
  } as unknown as SessionRecord;
}
const art = (slug: string, promptIds: string[], versions: number) => ({ slug, firstTs: "2026-01-01T00:00:00.000Z", lastTs: "2026-01-01T00:00:00.000Z", versions, actions: { publish: versions }, promptIds });

describe("buildArtifactAnalytics", () => {
  test("cost per producing prompt, cross-session merge, dedup total", () => {
    const s1 = session("s1", [turn("p1", 1, "a"), turn("p1", 2, "b"), turn("p2", 4, "c")], [art(SLUG, ["p1"], 2), art("other", ["p1", "p2"], 1)]);
    const s2 = session("s2", [turn("q1", 8, "d")], [art(SLUG, ["q1"], 1)]);
    const a = buildArtifactAnalytics([s1, s2]);
    expect(a.sessionsWithArtifacts).toBe(2);
    expect(a.totalArtifacts).toBe(2);
    expect(a.totalVersions).toBe(4);
    const r = a.artifacts.find((x) => x.slug === SLUG)!;
    expect(r).toMatchObject({ sessions: 2, versions: 3, prompts: 2, cost: 11 });
    expect(r.costPerVersion).toBeCloseTo(11 / 3);
    // p1 (3) + p2 (4) + q1 (8), each once even though p1 touched two artifacts.
    expect(a.totalCost).toBe(15);
    expect(a.totalPrompts).toBe(3);
  });

  test("limit and empty scope", () => {
    const s = session("s1", [turn("p1", 1, "a")], [art("a", ["p1"], 1), art("b", [], 1)]);
    expect(buildArtifactAnalytics([s], { limit: 1 }).artifacts).toHaveLength(1);
    expect(buildArtifactAnalytics([], {}).totalArtifacts).toBe(0);
  });
});

describe("foldArtifact prompt cap", () => {
  test("sets promptsTruncated when prompt ids exceed the cap", async () => {
    const { foldArtifact, MAX_ARTIFACT_PROMPTS } = await import("../src/parser.js");
    const mk = (ids: string[]) => ({ slug: SLUG, firstTs: "a", lastTs: "b", versions: 1, actions: { publish: 1 }, promptIds: ids });
    const a = mk(Array.from({ length: MAX_ARTIFACT_PROMPTS }, (_, i) => `p${i}`));
    foldArtifact(a, mk(["p0"]));
    expect(a.promptsTruncated).toBeUndefined();
    foldArtifact(a, mk(["extra"]));
    expect(a.promptsTruncated).toBe(true);
    expect(a.promptIds.length).toBe(MAX_ARTIFACT_PROMPTS);
  });
});
