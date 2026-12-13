import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile, hookPlugin } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildContextTax } from "../src/context-tax.js";
import { getModelPricing } from "../src/cost.js";
import { CHARS_PER_TOKEN } from "../src/claude-md.js";
import type { ScanEntry, SessionRecord, TurnRecord, ContextInjection } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "ctxtax-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[], isSubagent = false) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent, agentId: isSubagent ? "agent-1" : null };
  return parseFile(entry);
}
const att = (a: Record<string, unknown>, ts: string) => ({ type: "attachment", uuid: `x-${ts}`, timestamp: ts, attachment: a });

describe("parseFile context injections", () => {
  test("sizes by source, no text stored", async () => {
    const { meta } = await parse([
      att({ type: "hook_additional_context", hookName: "UserPromptSubmit", hookEvent: "UserPromptSubmit", hookKinds: ["PluginHookText foo@market"], content: ["abc", "de"] }, "2026-01-01T00:00:00.000Z"),
      att({ type: "hook_additional_context", hookName: "SessionStart", hookEvent: "SessionStart", hookKinds: [], content: ["x".repeat(10)] }, "2026-01-01T00:00:01.000Z"),
      att({ type: "deferred_tools_delta", addedNames: ["a"], addedLines: ["l1", "l22"], surfacedDefinitions: [{ name: "a", definition: { name: "a" } }] }, "2026-01-01T00:00:02.000Z"),
      att({ type: "mcp_instructions_delta", addedNames: ["srv1", "srv2"], addedBlocks: ["12345", "123"] }, "2026-01-01T00:00:03.000Z"),
      att({ type: "agent_listing_delta", addedLines: ["aaaa"], isInitial: true }, "2026-01-01T00:00:04.000Z"),
      att({ type: "deferred_tools_record", entries: [], toolInputCopies: [{ id: "i", copy: "zzz" }] }, "2026-01-01T00:00:05.000Z"),
    ]);
    const inj = meta.contextInjections!;
    // deferred_tools_record is unverified and no longer counted.
    expect(inj.map((i) => [i.kind, i.name, i.event, i.chars, i.count]).sort()).toEqual([
      ["agents", "agent listing", "", 4, 1],
      ["hook", "(settings hook)", "SessionStart", 10, 1],
      ["hook", "foo@market", "UserPromptSubmit", 5, 1],
      ["mcp", "srv1", "", 5, 1],
      ["mcp", "srv2", "", 3, 1],
      ["tools", "deferred tools", "", 5, 1],
      ["tools", "surfaced tool schemas", "", JSON.stringify({ name: "a" }).length, 1],
    ]);
    expect(inj.find((i) => i.name === "foo@market")!.ts).toEqual([Date.parse("2026-01-01T00:00:00.000Z") / 1000]);
    expect(JSON.stringify(meta.contextInjections)).not.toContain("abc");
  });

  test("subagent files tag agentId and mergeMeta concatenates", async () => {
    const a = await parse([att({ type: "agent_listing_delta", addedLines: ["xx"] }, "2026-01-01T00:00:02.000Z")]);
    const b = await parse([att({ type: "agent_listing_delta", addedLines: ["yyy"] }, "2026-01-01T00:00:01.000Z")], true);
    expect(b.meta.contextInjections![0]!.agentId).toBe("agent-1");
    const m = mergeMeta(a.meta, b.meta).contextInjections!;
    expect(m.map((i) => [i.agentId ?? "", i.chars]).sort()).toEqual([["", 2], ["agent-1", 3]]);
  });

  test("no cap: thousands of injections aggregate per source and survive merging subagent files", async () => {
    const main = Array.from({ length: 1500 }, (_, i) => att({ type: "hook_additional_context", hookEvent: "UserPromptSubmit", hookKinds: ["PluginHookText p@m"], content: ["x".repeat(10 + (i % 2))] }, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()));
    const sub = Array.from({ length: 1500 }, (_, i) => att({ type: "hook_additional_context", hookEvent: "UserPromptSubmit", hookKinds: ["PluginHookText p@m"], content: ["y".repeat(5)] }, new Date(Date.UTC(2026, 0, 1, 1, 0, i)).toISOString()));
    const a = await parse(main), b = await parse(sub, true);
    expect(a.meta.contextInjections).toHaveLength(1);
    expect(a.meta.contextInjections![0]).toMatchObject({ count: 1500, chars: 750 * 10 + 750 * 11 });
    expect(a.meta.contextInjections![0]!.charsEach).toHaveLength(1500);
    const m = mergeMeta(a.meta, b.meta).contextInjections!;
    expect(m).toHaveLength(2);
    expect(m.reduce((n, i) => n + i.count, 0)).toBe(3000);
    expect(m.find((i) => i.agentId === "agent-1")).toMatchObject({ count: 1500, chars: 7500 });
    expect(m.find((i) => i.agentId === "agent-1")!.charsEach).toBeUndefined();
  });

  test("skill_listing is a per-thread injection", async () => {
    const a = await parse([att({ type: "skill_listing", content: "z".repeat(40), names: ["a"], isInitial: true }, "2026-01-01T00:00:00.000Z")], true);
    expect(a.meta.contextInjections![0]).toMatchObject({ kind: "skills", agentId: "agent-1", chars: 40 });
  });

  test("hookPlugin", () => {
    expect(hookPlugin(["OfficialPluginHookText superpowers@claude-plugins-official"])).toBe("superpowers@claude-plugins-official");
    expect(hookPlugin(["PluginHookText"])).toBe("(unnamed plugin hook)");
    expect(hookPlugin(undefined)).toBe("(settings hook)");
  });
});

function turn(ts: string, agentId: string | null = null): TurnRecord {
  return { uuid: `${ts}-${agentId}`, sessionId: "s1", timestamp: ts, model: "claude-sonnet-5-5", promptId: "p", isSubagent: !!agentId, agentId, cost: { totalCost: 1 } } as unknown as TurnRecord;
}
function session(id: string, turns: TurnRecord[], injections: ContextInjection[], extra: Record<string, unknown> = {}): SessionRecord {
  return {
    sessionId: id, projectKey: "-x-proj", projectName: "proj", firstTimestamp: turns[0]!.timestamp, lastTimestamp: turns[turns.length - 1]!.timestamp,
    turns, totals: {}, totalCost: turns.length, hasSubagents: false, subagentCount: 0, meta: { contextInjections: injections, ...extra },
  } as unknown as SessionRecord;
}

describe("buildContextTax", () => {
  const p = getModelPricing("claude-sonnet-5-5");
  const inj = (ts: string, chars: number, o: Partial<ContextInjection> = {}): ContextInjection => ({ ts: [Date.parse(ts) / 1000], count: 1, kind: "hook", name: "pl@m", event: "UserPromptSubmit", chars, agentId: null, ...o });

  test("prices cache-write once plus cache-read on later turns of the same thread", () => {
    const tokens = 3500 / CHARS_PER_TOKEN;
    const s = session("s1", [turn("2026-01-01T00:00:01.000Z"), turn("2026-01-01T00:00:03.000Z"), turn("2026-01-01T00:00:05.000Z"), turn("2026-01-01T00:00:04.000Z", "ag")],
      [inj("2026-01-01T00:00:02.000Z", 3500), inj("2026-01-01T00:00:00.500Z", 3500, { kind: "agents", name: "agent listing", event: "" })]);
    const r = buildContextTax([s]);
    // hook at t=2 -> 2 later main turns; agents listing at t=0.5 -> 3 later main turns.
    const hook = r.sources.find((x) => x.kind === "hook")!;
    expect(hook.cost).toBeCloseTo((tokens / 1e6) * (p.cacheWrite5m + 2 * p.cacheRead), 9);
    expect(r.sources.find((x) => x.kind === "agents")!.cost).toBeCloseTo((tokens / 1e6) * (p.cacheWrite5m + 3 * p.cacheRead), 9);
    expect(r.totalTokens).toBeCloseTo(2 * tokens);
    expect(r.prompts).toBe(1);
    expect(r.tokensPerPrompt).toBeCloseTo(2 * tokens);
    expect(r.share).toBeCloseTo(r.totalCost / 4);
    expect(r.sessions[0]!.topSource).toContain("agents");
  });

  test("subagent injections count only that agent's later turns; repeats aggregate per source", () => {
    const s = session("s1", [turn("2026-01-01T00:00:01.000Z"), turn("2026-01-01T00:00:03.000Z", "ag"), turn("2026-01-01T00:00:04.000Z", "ag")],
      [inj("2026-01-01T00:00:02.000Z", 350, { agentId: "ag" }), inj("2026-01-01T00:00:02.500Z", 350, { agentId: "ag" })]);
    const r = buildContextTax([s]);
    expect(r.sources).toHaveLength(1);
    expect(r.sources[0]).toMatchObject({ injections: 2, sessions: 1 });
    expect(r.sources[0]!.cost).toBeCloseTo(2 * (100 / 1e6) * (p.cacheWrite5m + 2 * p.cacheRead), 9);
  });

  test("injections stop being read after a compaction of their own thread; a re-send after it is a new injection", () => {
    const tokens = 3500 / CHARS_PER_TOKEN;
    const turns = [turn("2026-01-01T00:00:01.000Z"), turn("2026-01-01T00:00:03.000Z"), turn("2026-01-01T00:00:05.000Z"), turn("2026-01-01T00:00:07.000Z"), turn("2026-01-01T00:00:06.000Z", "ag")];
    const ev = (timestamp: string, o: Record<string, unknown> = {}) => ({ timestamp, trigger: "auto", preTokens: 2, postTokens: 1, durationMs: 1, ...o });
    const s = session("s1", turns, [inj("2026-01-01T00:00:02.000Z", 3500), inj("2026-01-01T00:00:02.000Z", 3500, { kind: "agents", name: "agent listing", event: "", agentId: "ag" })], {
      // main compaction at t=4; a subagent compaction of another agent must not affect the main thread.
      compactEvents: [ev("2026-01-01T00:00:04.000Z"), ev("2026-01-01T00:00:02.500Z", { isSubagent: true, agentId: "other" })],
    });
    const r = buildContextTax([s]);
    // main: one later turn (t=3) before the compaction, not three; subagent "ag" is unaffected by the main compaction.
    expect(r.sources.find((x) => x.kind === "hook")!.cost).toBeCloseTo((tokens / 1e6) * (p.cacheWrite5m + 1 * p.cacheRead), 9);
    expect(r.sources.find((x) => x.kind === "agents")!.cost).toBeCloseTo((tokens / 1e6) * (p.cacheWrite5m + 1 * p.cacheRead), 9);
    // re-sent after the compaction: priced as a fresh write read on the later turns
    const s2 = session("s1", turns, [inj("2026-01-01T00:00:02.000Z", 3500), inj("2026-01-01T00:00:04.500Z", 3500)], { compactEvents: [ev("2026-01-01T00:00:04.000Z")] });
    expect(buildContextTax([s2]).totalCost).toBeCloseTo((tokens / 1e6) * (2 * p.cacheWrite5m + (1 + 2) * p.cacheRead), 9);
  });

  test("includes skill listing and instruction loads; folds by kind; filters", () => {
    const s = session("s1", [turn("2026-01-01T00:00:01.000Z"), turn("2026-01-01T00:00:03.000Z")], [inj("2026-01-01T00:00:00.000Z", 700, { kind: "skills", name: "skill listing", event: "" })], {
      instructionLoads: [
        { ts: "2026-01-01T00:00:00.000Z", path: "/a/CLAUDE.md", kind: "CLAUDE.md", scope: "project", trigger: "initial", chars: 350, tokens: 100, isSubagent: false, count: 1 },
        { ts: "2026-01-01T00:00:00.000Z", path: "/a/CLAUDE.md", kind: "CLAUDE.md", scope: "project", trigger: "initial", chars: 350, tokens: 100, isSubagent: true, count: 1 },
      ],
    });
    const r = buildContextTax([s]);
    expect(r.byKind.map((k) => k.kind).sort()).toEqual(["instructions", "skills"]);
    expect(r.sources.find((x) => x.kind === "skills")!.tokens).toBeCloseTo(700 / CHARS_PER_TOKEN);
    expect(r.sources.find((x) => x.kind === "instructions")!.injections).toBe(1);
    expect(buildContextTax([s], { project: "nomatch" }).sessionsInScope).toBe(0);
    expect(buildContextTax([session("e", [turn("2026-01-01T00:00:01.000Z")], [])]).sessionsWithTax).toBe(0);
  });
});
