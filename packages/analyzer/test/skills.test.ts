import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile, skillPlugin } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildSkillAnalytics } from "../src/skills.js";
import { CHARS_PER_TOKEN } from "../src/claude-md.js";
import type { ScanEntry, SessionRecord, TurnRecord } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "skills-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[], isSubagent = false) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent, agentId: isSubagent ? "agent-1" : null };
  return parseFile(entry);
}

const usage = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const userLine = (promptId: string, ts: string) => ({ type: "user", uuid: `u-${promptId}`, promptId, timestamp: ts, message: { role: "user", content: "hi" } });
const skillTool = (id: string, skill: string, ts: string) => ({
  type: "assistant", uuid: `a-${id}`, timestamp: ts,
  message: { id: `m-${id}`, model: "claude-sonnet-5-5", usage, content: [{ type: "tool_use", id, name: "Skill", input: { skill } }] },
});
const invoked = (names: string[], ts: string) => ({
  type: "attachment", uuid: `i-${ts}`, timestamp: ts,
  attachment: { type: "invoked_skills", skills: names.map((name) => ({ name, path: `plugin:${name}`, content: "body" })) },
});
const listing = (names: string[], content: string, isInitial: boolean, ts: string) => ({
  type: "attachment", uuid: `l-${ts}`, timestamp: ts,
  attachment: { type: "skill_listing", content, isInitial, skillCount: names.length, names, digests: [] },
});

describe("skillPlugin", () => {
  test("prefix, builtin, user", () => {
    expect(skillPlugin("superpowers:brainstorming")).toBe("superpowers");
    expect(skillPlugin("claude-api")).toBe("builtin");
    expect(skillPlugin("usage-report")).toBe("user");
  });
});

describe("parseFile skills", () => {
  test("tool and attachment invocations, prompt attribution, dedup", async () => {
    const { meta } = await parse([
      userLine("p1", "2026-01-01T00:00:00.000Z"),
      skillTool("t1", "superpowers:brainstorming", "2026-01-01T00:00:01.000Z"),
      invoked(["superpowers:brainstorming", "usage-report"], "2026-01-01T00:00:02.000Z"),
      invoked(["superpowers:brainstorming", "usage-report"], "2026-01-01T00:00:09.000Z"),
    ]);
    const inv = meta.skills!.invocations;
    expect(inv.filter((i) => i.source === "tool")).toEqual([
      { ts: "2026-01-01T00:00:01.000Z", skill: "superpowers:brainstorming", plugin: "superpowers", promptId: "p1", source: "tool" },
    ]);
    const att = inv.filter((i) => i.source === "attachment");
    expect(att.map((i) => [i.skill, i.plugin])).toEqual([["superpowers:brainstorming", "superpowers"], ["usage-report", "user"]]);
    expect(att[0]!.promptId).toBe("p1");
  });

  test("skill listing sizes, initial vs delta, names", async () => {
    const big = "x".repeat(700);
    const { meta } = await parse([
      listing(["a:one", "b"], big, true, "2026-01-01T00:00:00.000Z"),
      listing(["c:three"], "y".repeat(70), false, "2026-01-01T00:01:00.000Z"),
    ]);
    expect(meta.skills!.listing).toEqual({
      events: 2, initialEvents: 1, chars: 770, maxChars: 700, maxSkillCount: 2, names: ["a:one", "b", "c:three"],
    });
  });

  test("mergeMeta combines skill data", async () => {
    const a = await parse([userLine("p1", "2026-01-01T00:00:00.000Z"), skillTool("t1", "x:y", "2026-01-01T00:00:01.000Z"), listing(["x:y"], "z".repeat(35), true, "2026-01-01T00:00:00.500Z")]);
    const b = await parse([listing(["x:y", "q"], "z".repeat(70), true, "2026-01-01T00:00:03.000Z")], true);
    const m = mergeMeta(a.meta, b.meta).skills!;
    expect(m.invocations).toHaveLength(1);
    expect(m.listing).toMatchObject({ events: 2, initialEvents: 2, chars: 105, maxChars: 70, maxSkillCount: 2 });
    expect(m.listing.names.sort()).toEqual(["q", "x:y"]);
  });
});

function turn(promptId: string | null, cost: number, model = "claude-sonnet-5-5"): TurnRecord {
  return {
    uuid: `${promptId}-${cost}-${Math.random()}`, sessionId: "s1", timestamp: "2026-01-01T00:00:00.000Z", model, promptId,
    isSubagent: false, agentId: null,
    cost: { inputCost: 0, outputCost: 0, cacheWriteCost: 0, cacheReadCost: 0, totalCost: cost },
  } as unknown as TurnRecord;
}

function session(id: string, turns: TurnRecord[], skills: SessionRecord["meta"]["skills"]): SessionRecord {
  return {
    sessionId: id, projectKey: "-Users-x-proj", projectName: "proj", firstTimestamp: "2026-01-01T00:00:00.000Z",
    lastTimestamp: "2026-01-01T01:00:00.000Z", turns, totals: {}, totalCost: 0, hasSubagents: false, subagentCount: 0,
    meta: { skills } as unknown as SessionRecord["meta"],
  } as unknown as SessionRecord;
}

const inv = (skill: string, promptId: string | null, source: "tool" | "attachment" = "tool") =>
  ({ ts: "2026-01-01T00:00:00.000Z", skill, plugin: skillPlugin(skill), promptId, source });
const noListing = { events: 0, initialEvents: 0, chars: 0, maxChars: 0, maxSkillCount: 0, names: [] };

describe("buildSkillAnalytics", () => {
  test("cost attribution per prompt, plugin rollup without double count, attachment dedup", () => {
    const s1 = session("s1", [turn("p1", 1), turn("p1", 2), turn("p2", 4), turn(null, 8)], {
      invocations: [
        inv("sp:a", "p1"), inv("sp:a", "p1"), inv("sp:b", "p1"),
        inv("sp:a", "p2", "attachment"),     // ignored: a tool call for sp:a exists in the session
        inv("usage-report", "p2", "attachment"),
        inv("usage-report", "p2", "attachment"), // duplicate snapshot, ignored
      ],
      listing: noListing,
    });
    const r = buildSkillAnalytics([s1]);
    const a = r.skills.find((x) => x.skill === "sp:a")!;
    expect(a).toMatchObject({ invocations: 2, toolInvocations: 2, sessions: 1, prompts: 1, cost: 3, avgCostPerInvocation: 1.5 });
    expect(r.skills.find((x) => x.skill === "usage-report")).toMatchObject({ invocations: 1, plugin: "user", cost: 4 });
    const sp = r.plugins.find((x) => x.plugin === "sp")!;
    expect(sp).toMatchObject({ invocations: 3, skillsInvoked: 2, prompts: 1, cost: 3 });
    expect(r.totalInvocations).toBe(4);
    expect(r.sessionsWithInvocations).toBe(1);
  });

  test("listing overhead and never-invoked skills", () => {
    const chars = 3500; // 1000 tokens
    const mk = (id: string, names: string[]) => session(id, [turn("p", 0), turn("p", 0)], {
      invocations: [], listing: { events: 1, initialEvents: 1, chars, maxChars: chars, maxSkillCount: names.length, names },
    });
    const s1 = mk("s1", ["sp:a", "sp:b"]);
    s1.meta.skills!.invocations.push(inv("sp:a", "p"));
    const s2 = mk("s2", ["sp:a", "sp:b"]);
    const r = buildSkillAnalytics([s1, s2]);
    expect(r.listing.sessionsWithListing).toBe(2);
    expect(r.listing.avgListingTokens).toBeCloseTo(chars / CHARS_PER_TOKEN);
    expect(r.listing.avgSkillsListed).toBe(2);
    expect(r.listing.avgTokensPerSkill).toBeCloseTo(500);
    expect(r.listing.estCost).toBeGreaterThan(0);
    expect(r.neverInvoked).toEqual([{ skill: "sp:b", plugin: "sp", listedSessions: 2 }]);
    expect(r.plugins[0]).toMatchObject({ plugin: "sp", skillsListed: 2, skillsInvoked: 1, estListingTokens: 1000 });
  });

  test("project filter", () => {
    const s = session("s1", [turn("p", 1)], { invocations: [inv("x", "p")], listing: noListing });
    expect(buildSkillAnalytics([s], { project: "nomatch" }).sessionsInScope).toBe(0);
  });
});
