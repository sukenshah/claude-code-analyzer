import { test, describe, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { readSubagentMeta, buildSubagentInfos, buildSubagentAnalytics, isModelMismatch } from "../src/subagents.js";
import type { ScanEntry, TurnRecord } from "../src/types.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "subagents-test-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function entry(id: string, session = "s1"): ScanEntry {
  return { sessionId: session, projectKey: "-Users-x-git-proj", filePath: join(dir, `${id}.jsonl`), isSubagent: true, agentId: id };
}
function turn(agentId: string, model: string, cost: number, ts = "2026-01-01T00:00:00.000Z", session = "s1"): TurnRecord {
  return {
    uuid: `${agentId}-${ts}-${model}`, sessionId: session, timestamp: ts, model, isSubagent: true, agentId,
    usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 },
    cost: { inputCost: 0, outputCost: 0, cacheWriteCost: 0, cacheReadCost: 0, totalCost: cost },
  } as unknown as TurnRecord;
}

describe("readSubagentMeta", () => {
  test("reads sibling meta.json", () => {
    writeFileSync(join(dir, "agent-a.meta.json"), JSON.stringify({ agentType: "Explore", model: "haiku" }));
    expect(readSubagentMeta(join(dir, "agent-a.jsonl"))).toEqual({ agentType: "Explore", model: "haiku" });
  });
  test("missing file", () => expect(readSubagentMeta(join(dir, "nope.jsonl"))).toBeNull());
  test("invalid JSON and non-objects", () => {
    writeFileSync(join(dir, "bad.meta.json"), "{oops");
    writeFileSync(join(dir, "arr.meta.json"), "[1]");
    expect(readSubagentMeta(join(dir, "bad.jsonl"))).toBeNull();
    expect(readSubagentMeta(join(dir, "arr.jsonl"))).toBeNull();
  });
});

describe("isModelMismatch", () => {
  test("alias matches full id", () => expect(isModelMismatch("sonnet", ["claude-sonnet-4-6"])).toBe(false));
  test("different family", () => expect(isModelMismatch("opus", ["claude-sonnet-4-6"])).toBe(true));
  test("inherit / null / no turns never mismatch", () => {
    expect(isModelMismatch("inherit", ["x"])).toBe(false);
    expect(isModelMismatch(null, ["x"])).toBe(false);
    expect(isModelMismatch("opus", [])).toBe(false);
  });
});

describe("buildSubagentInfos + analytics", () => {
  function setup() {
    writeFileSync(join(dir, "agent-a.meta.json"), JSON.stringify({ agentType: "general-purpose", description: "A", model: "sonnet", finished: true, requestShape: "background", pickedEffortModel: "m1" }));
    writeFileSync(join(dir, "agent-b.meta.json"), JSON.stringify({ agentType: "Explore", description: "B", model: "opus" }));
    // agent-c: no meta file, no turns
    const entries = [entry("agent-a"), entry("agent-b"), entry("agent-c"), { ...entry("main"), isSubagent: false, agentId: null }];
    const turns = [
      turn("agent-a", "claude-sonnet-4-6", 1), turn("agent-a", "claude-sonnet-4-6", 0.5, "2026-01-01T00:01:00.000Z"),
      turn("agent-b", "claude-sonnet-4-6", 2),
    ];
    return buildSubagentInfos(entries, turns);
  }

  test("infos", () => {
    const infos = setup();
    expect(infos.map((i) => i.agentId)).toEqual(["agent-a", "agent-b", "agent-c"]);
    const a = infos[0];
    expect(a).toMatchObject({ turns: 2, cost: 1.5, tokens: 20, finished: true, modelMismatch: false, projectName: "proj", lastTimestamp: "2026-01-01T00:01:00.000Z" });
    expect(infos[1]).toMatchObject({ modelMismatch: true, finished: null });
    expect(infos[2]).toMatchObject({ agentType: "unknown", turns: 0, cost: 0, requestedModel: null, modelMismatch: false });
  });

  test("analytics", () => {
    const an = buildSubagentAnalytics(setup());
    expect(an.total).toBe(3);
    expect(an.totalCost).toBeCloseTo(3.5);
    expect(an.byAgentType[0]).toMatchObject({ agentType: "Explore", count: 1, cost: 2 });
    expect(an.mismatches).toEqual({ count: 1, cost: 2 });
    expect(an.noFinishedFlag.count).toBe(2);
    expect(an.noFinishedFlag.cost).toBeCloseTo(2);
    expect(an.byRequestedModel.find((m) => m.requestedModel === "opus")!.actualModels).toEqual({ "claude-sonnet-4-6": 1 });
    expect(an.byShape).toEqual({ background: 1, "(none)": 2 });
    expect(an.pickedEffortModel).toEqual({ m1: 1 });
    expect(an.topAgents[0].agentId).toBe("agent-b");
  });

  test("project and days filters", () => {
    const infos = setup();
    expect(buildSubagentAnalytics(infos, { project: "zzz" }).total).toBe(0);
    expect(buildSubagentAnalytics(infos, { project: "proj" }).total).toBe(3);
    expect(buildSubagentAnalytics(infos, { days: 1 }).total).toBe(0);
  });
});
