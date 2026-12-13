import { test, describe, expect } from "vitest";
import { buildRecommendations } from "../src/recommendations.js";
import { calculateCost, simulateCost } from "../src/cost.js";
import type { SubagentInfo } from "../src/subagents.js";
import type { SessionMeta, SessionRecord, TurnRecord } from "../src/types.js";

function meta(o: Partial<SessionMeta> = {}): SessionMeta {
  return {
    aiTitle: null, entrypoint: null, gitBranch: null, permissionMode: null, version: null,
    mcpTools: [], mcpToolCalls: {}, compactEvents: [], limitHitCount: 0,
    hookInvocations: 0, hookErrors: 0, hookDurationMs: 0, queuedMessages: 0,
    apiErrorCount: 0, turnDurationsMs: [], toolCalls: {}, toolErrors: {}, permissionDenials: {},
    queuedSystemMessages: 0, queueAbsorbedMidTurn: 0, permissionDecisions: {}, bashTimeouts: 0, bashLargeOutputs: 0,
    ...o,
  };
}
let u = 0;
function turn(o: Partial<TurnRecord> = {}): TurnRecord {
  const usage = o.usage ?? { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const model = o.model ?? "claude-sonnet-5-5";
  return {
    uuid: `u${u++}`, parentUuid: null, sessionId: "s1", projectKey: "p", timestamp: "2026-01-01T10:00:00.000Z", model, usage,
    cost: calculateCost(usage, model), isSubagent: false, agentId: null, sourceFile: "/f.jsonl",
    cacheMissTokens: 0, cacheMissReason: null, ephemeral5mTokens: 0, ephemeral1hTokens: 0, messageId: null, thinkingTokens: 0,
    promptId: "p1", promptOrigin: "human", toolUseCount: 0, effort: null, ...o,
  };
}
function session(turns: TurnRecord[], m: SessionMeta = meta()): SessionRecord {
  // Stretch the data over 30 days so `days: 30` is the effective window (window = min(days, max(7, span))).
  if (turns.length > 1 && turns.every((t) => t.timestamp === "2026-01-01T10:00:00.000Z")) turns[turns.length - 1]!.timestamp = "2026-01-31T10:00:00.000Z";
  return {
    sessionId: turns[0]?.sessionId ?? "s1", projectKey: "p", projectName: "proj", firstTimestamp: turns[0]!.timestamp,
    lastTimestamp: turns[turns.length - 1]!.timestamp, turns,
    totals: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    totalCost: turns.reduce((a, t) => a + t.cost.totalCost, 0), hasSubagents: false, subagentCount: 0, meta: m,
  };
}
const ids = (r: ReturnType<typeof buildRecommendations>) => r.map((x) => x.id);
const BIG = { input_tokens: 1000, output_tokens: 1_000_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const base = (n = 3) => Array.from({ length: n }, () => turn());
const opts = { days: 30 };

describe("buildRecommendations", () => {
  test("empty input and quiet sessions yield nothing", () => {
    expect(buildRecommendations([])).toEqual([]);
    expect(buildRecommendations([session(base())], opts)).toEqual([]);
  });

  test("subagent-model: routine opus agents repriced on sonnet; other types and sonnet skipped", () => {
    const info = (agentId: string, agentType: string) => ({ sessionId: "s1", agentId, agentType }) as SubagentInfo;
    const mk = (agentId: string, model: string) => turn({ isSubagent: true, agentId, model, usage: BIG });
    const s = session([turn(), mk("a1", "claude-opus-5-5"), mk("a2", "claude-opus-5-5"), mk("a3", "claude-sonnet-5-5")]);
    const r = buildRecommendations([s], { ...opts, subagents: [info("a1", "Explore"), info("a2", "code-reviewer"), info("a3", "general-purpose")] });
    const rec = r.find((x) => x.id === "subagent-model")!;
    expect(rec.category).toBe("model");
    expect(rec.confidence).toBe("medium");
    expect(rec.estMonthlySavings).toBeCloseTo(calculateCost(BIG, "claude-opus-5-5").totalCost - simulateCost(BIG, "claude-sonnet-5-5"), 6);
    expect(rec.detail).toMatch(/Assumes/);
    // no subagent metadata -> rule off; only non-routine opus -> off
    expect(ids(buildRecommendations([s], opts))).not.toContain("subagent-model");
    expect(ids(buildRecommendations([s], { ...opts, subagents: [info("a2", "code-reviewer")] }))).not.toContain("subagent-model");
  });

  test("extrapolates the window to 30 days", () => {
    const info = { sessionId: "s1", agentId: "a1", agentType: "Explore" } as SubagentInfo;
    const s = session([turn(), turn({ isSubagent: true, agentId: "a1", model: "claude-opus-5-5", usage: BIG })]);
    const a = buildRecommendations([s], { days: 30, subagents: [info] })[0]!.estMonthlySavings;
    const b = buildRecommendations([s], { days: 15, subagents: [info] })[0]!.estMonthlySavings;
    expect(b).toBeCloseTo(a * 2, 6);
  });

  test("skills-unused: only when listed skills were never invoked", () => {
    const listing = { events: 1, initialEvents: 1, chars: 7_000_000, maxChars: 7_000_000, maxSkillCount: 10, names: ["a", "b", "c", "d", "e"] };
    const withSkills = (invocations: Array<{ skill: string; source: "tool"; promptId: string | null }>) =>
      session(base(20), meta({ skills: { invocations: invocations as never, listing: listing as never } }));
    const r = buildRecommendations([withSkills([{ skill: "a", source: "tool", promptId: null }])], opts);
    const rec = r.find((x) => x.id === "skills-unused")!;
    expect(rec.category).toBe("skills");
    expect(rec.title).toContain("4 skills");
    const all = ["a", "b", "c", "d", "e"].map((skill) => ({ skill, source: "tool" as const, promptId: null }));
    expect(ids(buildRecommendations([withSkills(all)], opts))).not.toContain("skills-unused");
  });

  test("mcp-unused: injected server never called; called server not flagged", () => {
    const inj = (name: string) => ({ ts: [Date.parse("2026-01-01T09:00:00.000Z") / 1000], count: 1, kind: "mcp" as const, name, event: "", chars: 7_000_000, agentId: null });
    const s = (calls: Record<string, number>) => session(base(20), meta({ contextInjections: [inj("alpha"), inj("beta")], toolCalls: calls }));
    const rec = buildRecommendations([s({ mcp__alpha__do: 3 })], opts).find((x) => x.id === "mcp-unused")!;
    expect(rec.title).toContain("1 MCP server");
    expect(rec.category).toBe("context");
    expect(ids(buildRecommendations([s({ mcp__alpha__do: 1, mcp__beta__go: 1 })], opts))).not.toContain("mcp-unused");
  });

  test("hook-injections: heavy repeated hooks only", () => {
    const inj = (chars: number) => ({ ts: [Date.parse("2026-01-01T09:00:00.000Z") / 1000], count: 1, kind: "hook" as const, name: "pl@m", event: "UserPromptSubmit", chars, agentId: null });
    const mk = (chars: number) => session(base(40), meta({ contextInjections: Array.from({ length: 12 }, () => inj(chars)) }));
    expect(ids(buildRecommendations([mk(3_500_000)], opts))).toContain("hook-injections");
    expect(ids(buildRecommendations([mk(100)], opts))).not.toContain("hook-injections");
  });

  test("claude-md-size: 30% of CLAUDE.md load cost", () => {
    const load = (kind: string) => ({ ts: "2026-01-01T09:00:00.000Z", path: "/x", kind, scope: "project", chars: 7_000_000, tokens: 2_000_000, trigger: "session_start", isSubagent: false, count: 1 });
    const s = (kind: string) => session(base(60), meta({ instructionLoads: [load(kind)] as never }));
    const rec = buildRecommendations([s("CLAUDE.md")], opts).find((x) => x.id === "claude-md-size")!;
    expect(rec.estMonthlySavings).toBeGreaterThan(0.5);
    expect(rec.detail).toContain("30%");
    expect(ids(buildRecommendations([s("memory")], opts))).not.toContain("claude-md-size");
  });

  test("idle-compactions: idle only, with a rebuild cost", () => {
    const rebuild = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 5_000_000, cache_read_input_tokens: 0 };
    const ev = (idle: boolean) => ({ timestamp: "2026-01-01T10:00:00.000Z", trigger: "auto", preTokens: 200_000, postTokens: 20_000, durationMs: 1, idle });
    const mk = (idle: boolean) => session([turn({ timestamp: "2026-01-01T09:00:00.000Z" }), turn({ timestamp: "2026-01-01T11:00:00.000Z", usage: rebuild })], meta({ compactEvents: [ev(idle)] }));
    const rec = buildRecommendations([mk(true)], opts).find((x) => x.id === "idle-compactions")!;
    expect(rec.category).toBe("compaction");
    expect(rec.confidence).toBe("low");
    expect(ids(buildRecommendations([mk(false)], opts))).not.toContain("idle-compactions");
  });

  test("cache-miss: top reason; none without misses", () => {
    const miss = turn({ cacheMissTokens: 5_000_000, cacheMissReason: "tools_changed" });
    const rec = buildRecommendations([session([turn(), miss])], opts).find((x) => x.id === "cache-miss")!;
    expect(rec.title).toContain("tools_changed");
    expect(rec.confidence).toBe("medium");
    expect(ids(buildRecommendations([session(base())], opts))).not.toContain("cache-miss");
  });

  test("thinking-drops: top change kind", () => {
    const drop = { timestamp: "2026-01-01T10:00:00.000Z", model: "claude-opus-5-5", querySource: null, reason: null, reasonCounts: {}, blocksDropped: 1, turnsDropped: 1, blocksSent: 1, changeKinds: ["system"], turnUuid: null, cacheWriteTokens: 1_000_000, cacheReadTokens: 0, cacheWriteCost: 0, estWasteCost: 10, cacheMissReason: null };
    const rec = buildRecommendations([session(base(), meta({ thinkingDrops: [drop] }))], opts).find((x) => x.id === "thinking-drops")!;
    expect(rec.category).toBe("cache");
    expect(rec.estMonthlySavings).toBeCloseTo(5, 6);
    expect(ids(buildRecommendations([session(base())], opts))).not.toContain("thinking-drops");
  });

  test("long-sessions: expensive turns past 200K vs smaller contexts", () => {
    const small = { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 60_000 };
    const big = { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 500_000 };
    const mk = (u: typeof big) => session([...Array.from({ length: 5 }, () => turn({ usage: small })), ...Array.from({ length: 5 }, () => turn({ usage: u }))]);
    const rec = buildRecommendations([mk(big)], { ...opts, minSavings: 0 }).find((x) => x.id === "long-sessions")!;
    expect(rec.category).toBe("workflow");
    expect(rec.estMonthlySavings).toBeGreaterThan(0);
    expect(ids(buildRecommendations([mk(small)], { ...opts, minSavings: 0 }))).not.toContain("long-sessions");
  });

  test("ranked by savings desc; limit and minSavings apply", () => {
    const miss = turn({ cacheMissTokens: 5_000_000, cacheMissReason: "tools_changed" });
    const drop = { timestamp: "2026-01-01T10:00:00.000Z", model: "m", querySource: null, reason: null, reasonCounts: {}, blocksDropped: 1, turnsDropped: 1, blocksSent: 1, changeKinds: ["x"], turnUuid: null, cacheWriteTokens: 1, cacheReadTokens: 0, cacheWriteCost: 0, estWasteCost: 100, cacheMissReason: null };
    const s = session([turn(), miss], meta({ thinkingDrops: [drop] }));
    const r = buildRecommendations([s], opts);
    expect(r.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < r.length; i++) expect(r[i - 1]!.estMonthlySavings).toBeGreaterThanOrEqual(r[i]!.estMonthlySavings);
    expect(buildRecommendations([s], { ...opts, limit: 1 })).toHaveLength(1);
    expect(buildRecommendations([s], { ...opts, minSavings: 1e9 })).toEqual([]);
  });

  test("window = min(days, max(7, span)); summary present", () => {
    const info = { sessionId: "s1", agentId: "a1", agentType: "Explore" } as SubagentInfo;
    const s = session([turn(), turn({ isSubagent: true, agentId: "a1", model: "claude-opus-5-5", usage: BIG })]); // 30 day span
    const sav = (days?: number) => buildRecommendations([s], { days, subagents: [info] })[0]!;
    // days=90 on a 30-day span -> 30-day window, not 90.
    expect(sav(90).estMonthlySavings).toBeCloseTo(sav(30).estMonthlySavings, 6);
    expect(sav(7).estMonthlySavings).toBeCloseTo(sav(30).estMonthlySavings * 30 / 7, 6);
    // tiny span -> floor of 7 days even when days is larger.
    const tiny = session([turn(), turn({ isSubagent: true, agentId: "a1", model: "claude-opus-5-5", usage: BIG, timestamp: "2026-01-01T10:00:01.000Z" })]);
    tiny.turns[0]!.timestamp = "2026-01-01T10:00:00.000Z";
    const t = buildRecommendations([tiny], { days: 30, subagents: [info] })[0]!;
    expect(t.estMonthlySavings).toBeCloseTo(sav(7).estMonthlySavings, 6);
    expect(t.summary.length).toBeGreaterThan(5);
    expect(t.summary).not.toContain("Assumes");
  });

  test("subagent repricing prices 1h cache writes at the 1h rate", () => {
    const u = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 2_000_000, cache_read_input_tokens: 0 };
    const info = { sessionId: "s1", agentId: "a1", agentType: "Explore" } as SubagentInfo;
    const agent = turn({ isSubagent: true, agentId: "a1", model: "claude-opus-5-5", usage: u, ephemeral1hTokens: 2_000_000, cost: calculateCost(u, "claude-opus-5-5", { ephemeral5m: 0, ephemeral1h: 2_000_000 }) });
    const rec = buildRecommendations([session([turn(), agent])], { days: 30, subagents: [info] }).find((x) => x.id === "subagent-model")!;
    const expected = agent.cost.totalCost - calculateCost(u, "claude-sonnet-5-5", { ephemeral5m: 0, ephemeral1h: 2_000_000 }).totalCost;
    expect(rec.estMonthlySavings).toBeCloseTo(expected, 6);
    expect(expected).not.toBeCloseTo(agent.cost.totalCost - simulateCost(u, "claude-sonnet-5-5"), 3);
  });

  test("cache-miss excludes turns already counted as thinking drops or post-compaction rebuilds", () => {
    const miss = (o: Partial<TurnRecord>) => turn({ cacheMissTokens: 5_000_000, cacheMissReason: "tools_changed", ...o });
    const drop = { timestamp: "2026-01-01T10:00:00.000Z", model: "claude-opus-5-5", querySource: null, reason: null, reasonCounts: {}, blocksDropped: 1, turnsDropped: 1, blocksSent: 1, changeKinds: ["system"], turnUuid: "dropped", cacheWriteTokens: 1_000_000, cacheReadTokens: 0, cacheWriteCost: 0, estWasteCost: 10, cacheMissReason: null };
    const ev = { timestamp: "2026-01-01T10:30:00.000Z", trigger: "auto", preTokens: 2, postTokens: 1, durationMs: 1, idle: false };
    const ts = [miss({ uuid: "dropped" }), miss({ uuid: "postcompact", timestamp: "2026-01-01T11:00:00.000Z" })];
    const only = buildRecommendations([session(ts, meta({ thinkingDrops: [drop], compactEvents: [ev] }))], opts);
    expect(ids(only)).not.toContain("cache-miss");
    const withOther = buildRecommendations([session([...ts, miss({ uuid: "other", timestamp: "2026-01-01T12:00:00.000Z" })], meta({ thinkingDrops: [drop], compactEvents: [ev] }))], opts).find((x) => x.id === "cache-miss")!;
    expect(withOther.evidence.find((e) => e.label === "Turns affected")!.value).toBe(1);
  });
});
