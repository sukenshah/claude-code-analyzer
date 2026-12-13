import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile } from "../src/parser.js";
import { isTurnReported } from "../src/reconcile.js";
import type { ScanEntry } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "parser-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[], isSubagent = false) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent, agentId: isSubagent ? "agent-1" : null };
  return parseFile(entry);
}

const usage = (o: Record<string, unknown> = {}) => ({
  input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...o,
});
const asst = (uuid: string, id: string | undefined, content: unknown[], u: unknown = usage(), extra: Record<string, unknown> = {}) => ({
  type: "assistant", uuid, parentUuid: "p-" + uuid, timestamp: `2025-01-01T00:00:0${uuid.length}.000Z`,
  message: { id, model: "claude-sonnet-5-5", usage: u, content, ...extra },
});

describe("parseFile", () => {
  test("dedups lines by message.id; last usage, first uuid/timestamp; all tool_use counted", async () => {
    const { turns, meta } = await parse([
      asst("a", "msg1", [{ type: "thinking" }], usage({ output_tokens: 5, output_tokens_details: { thinking_tokens: 3 } })),
      asst("bb", "msg1", [{ type: "tool_use", id: "t1", name: "Bash" }], usage({ output_tokens: 50, output_tokens_details: { thinking_tokens: 3 } })),
      asst("ccc", "msg1", [{ type: "tool_use", id: "t2", name: "Read" }], usage({ output_tokens: 50, output_tokens_details: { thinking_tokens: 3 } })),
      asst("dddd", "msg2", [{ type: "text", text: "hi" }]),
      asst("eeeee", undefined, [{ type: "text", text: "no id" }]),
      asst("ffffff", undefined, [{ type: "text", text: "no id 2" }]),
    ]);
    expect(turns).toHaveLength(4);
    const t = turns[0]!;
    expect(t.uuid).toBe("a");
    expect(t.parentUuid).toBe("p-a");
    expect(t.timestamp).toBe("2025-01-01T00:00:01.000Z");
    expect(t.usage.output_tokens).toBe(50);
    expect(t.thinkingTokens).toBe(3);
    expect(t.messageId).toBe("msg1");
    expect(turns[2]!.messageId).toBeNull();
    expect(meta.toolCalls).toEqual({ Bash: 1, Read: 1 });
  });

  test("reads nested cache-miss path with top-level fallback", async () => {
    const { turns } = await parse([
      asst("a", "m1", [], usage(), { diagnostics: { cache_miss_reason: { type: "tools_changed", cache_missed_input_tokens: 1234 } } }),
      asst("bb", "m2", [], usage(), { diagnostics: { cache_miss_reason: { type: "x" }, cache_missed_input_tokens: 77 } }),
    ]);
    expect(turns[0]!.cacheMissTokens).toBe(1234);
    expect(turns[0]!.cacheMissReason).toBe("tools_changed");
    expect(turns[1]!.cacheMissTokens).toBe(77);
  });

  test("detects limit hits and API errors; no synthetic turns", async () => {
    const syn = (uuid: string, text: string, extra: Record<string, unknown> = {}) => ({
      type: "assistant", uuid, timestamp: "2025-01-01T00:00:00.000Z", ...extra,
      message: { id: "s" + uuid, model: "<synthetic>", content: [{ type: "text", text }], usage: usage({ input_tokens: 0, output_tokens: 0 }) },
    });
    const { turns, meta } = await parse([
      syn("a", "You've hit your session limit - resets 5pm"),
      syn("b", "You've hit your limit"),
      syn("c", "API Error: 500", { isApiErrorMessage: true }),
      syn("d", "API Error: overloaded"),
      syn("e", "Something else"),
    ]);
    expect(turns).toHaveLength(0);
    expect(meta.limitHitCount).toBe(2);
    expect(meta.apiErrorCount).toBe(2);
  });

  test("prices with the 1h/5m cache split", async () => {
    const { turns } = await parse([
      asst("a", "m", [], usage({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1_000_000 } })),
    ]);
    expect(turns[0]!.cost.cacheWriteCost).toBeCloseTo(4, 6); // sonnet-5-5 1h = 2x of $2
    expect(turns[0]!.ephemeral1hTokens).toBe(1_000_000);
  });

  test("counts stop hook summaries and skips Stop hook attachments", async () => {
    const { meta } = await parse([
      { type: "system", subtype: "stop_hook_summary", hookCount: 3, hookErrors: [{}], hookInfos: [{ command: "x" }] },
      { type: "attachment", attachment: { type: "hook_success", hookEvent: "Stop", durationMs: 5 } },
      { type: "attachment", attachment: { type: "hook_success", hookEvent: "PreToolUse", durationMs: 7 } },
    ]);
    expect(meta.hookInvocations).toBe(4);
    expect(meta.hookErrors).toBe(1);
    expect(meta.hookDurationMs).toBe(7);
  });

  test("maps tool errors to tool names, denials, and turn durations", async () => {
    const { meta } = await parse([
      asst("a", "m", [{ type: "tool_use", id: "t1", name: "Bash" }, { type: "tool_use", id: "t2", name: "mcp__x__y" }]),
      { type: "user", uuid: "u1", message: { content: [
        { type: "tool_result", tool_use_id: "t1", is_error: true },
        { type: "tool_result", tool_use_id: "t2", is_error: false },
        { type: "tool_result", tool_use_id: "nope", is_error: true },
      ] } },
      { type: "user", uuid: "u2", toolDenialKind: "automode-blocked", message: { content: "x" } },
      { type: "user", uuid: "u3", toolDenialKind: "automode-blocked", message: { content: [] } },
      { type: "system", subtype: "turn_duration", durationMs: 1500 },
    ]);
    expect(meta.toolErrors).toEqual({ Bash: 1, unknown: 1 });
    expect(meta.toolCalls).toEqual({ Bash: 1, mcp__x__y: 1 });
    expect(meta.mcpToolCalls).toEqual({ mcp__x__y: 1 });
    expect(meta.permissionDenials).toEqual({ "automode-blocked": 2 });
    expect(meta.turnDurationsMs).toEqual([1500]);
  });
});

const user = (extra: Record<string, unknown>, content: unknown = "hello") => ({
  type: "user", uuid: "u" + Math.random(), message: { content }, ...extra,
});
const toolResult = [{ type: "tool_result", tool_use_id: "t1", content: "ok" }];

describe("parseFile prompt attribution", () => {
  test("stamps promptId and origin; tool_result lines do not override origin; hyphens normalised", async () => {
    const { turns } = await parse([
      user({ promptId: "p1", turnOrigin: "human" }),
      asst("a", "m1", [{ type: "text", text: "x" }]),
      user({ promptId: "p1", turnOrigin: "peer" }, toolResult),
      asst("bb", "m2", [{ type: "text", text: "y" }]),
      user({ promptId: "p2", origin: { kind: "task-notification" } }),
      asst("ccc", "m3", [{ type: "text", text: "z" }]),
      user({ promptId: "p3", origin: "auto-continuation" }),
      asst("dddd", "m4", [{ type: "text", text: "w" }]),
      user({ promptId: "p4" }),
      asst("eeeee", "m5", [{ type: "text", text: "v" }]),
    ]);
    expect(turns.map((t) => t.promptId)).toEqual(["p1", "p1", "p2", "p3", "p4"]);
    expect(turns.map((t) => t.promptOrigin)).toEqual(["human", "human", "task_notification", "auto_continuation", null]);
  });

  test("turns before any user line have null promptId", async () => {
    const { turns } = await parse([asst("a", "m1", [])]);
    expect(turns[0]!.promptId).toBeNull();
    expect(turns[0]!.promptOrigin).toBeNull();
  });

  test("toolUseCount spans lines of a message group; effort is first non-empty", async () => {
    const { turns } = await parse([
      { ...asst("a", "m1", [{ type: "thinking" }]), effort: "" },
      { ...asst("bb", "m1", [{ type: "tool_use", id: "t1", name: "Bash" }]), effort: "high" },
      { ...asst("ccc", "m1", [{ type: "tool_use", id: "t2", name: "Read" }, { type: "tool_use", id: "t3", name: "Read" }]), effort: "low" },
      asst("dddd", "m2", [{ type: "text", text: "hi" }]),
    ]);
    expect(turns[0]!.toolUseCount).toBe(3);
    expect(turns[0]!.effort).toBe("high");
    expect(turns[1]!.toolUseCount).toBe(0);
    expect(turns[1]!.effort).toBeNull();
  });
});

describe("parseFile new meta", () => {
  test("permissionDecisions and bash counters", async () => {
    const { meta } = await parse([
      user({ permissionDecision: { decision: "accept", source: "config" } }, toolResult),
      user({ permissionDecision: { decision: "accept", source: "config" } }, toolResult),
      user({ permissionDecision: { decision: "reject", source: "user_reject", reasonType: "x" } }, toolResult),
      user({ toolUseResult: { stdout: "", timedOutAfterMs: 120000 } }, toolResult),
      user({ toolUseResult: { stdout: "big", persistedOutputPath: "/tmp/o" } }, toolResult),
      user({ toolUseResult: { timedOutAfterMs: 5 } }, toolResult),
      user({ toolUseResult: "string result" }, toolResult),
    ]);
    expect(meta.permissionDecisions).toEqual({ "accept/config": 2, "reject/user_reject": 1 });
    expect(meta.bashTimeouts).toBe(1);
    expect(meta.bashLargeOutputs).toBe(1);
  });

  test("queue classification", async () => {
    const q = (operation: string, extra: Record<string, unknown> = {}) => ({ type: "queue-operation", operation, ...extra });
    const { meta } = await parse([
      q("enqueue", { content: "please also do X" }),
      q("enqueue"),
      q("enqueue", { content: "  <task-notification>done" }),
      q("enqueue", { content: "<agent-message from=a>" }),
      q("remove", { reason: "absorbed_mid_turn" }),
      q("remove", { reason: "delivered_to_agent" }),
      q("dequeue"),
    ]);
    expect(meta.queuedMessages).toBe(2);
    expect(meta.queuedSystemMessages).toBe(2);
    expect(meta.queueAbsorbedMidTurn).toBe(1);
  });
  test("cost-state: last record per process segment, summed across resumes", async () => {
    const cs = (startTime: number, cost: number, extra: Record<string, unknown> = {}) => ({
      type: "cost-state", sessionId: "sess", startTime, totalCostUSD: cost,
      totalAPIDuration: cost * 10, totalToolDuration: cost * 2, totalDuration: cost * 100,
      totalLinesAdded: cost, totalLinesRemoved: 1,
      modelUsage: { "claude-opus-5-5": { costUSD: cost, inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } },
      ...extra,
    });
    const { meta } = await parse([
      asst("a", "m1", [{ type: "text", text: "x" }], usage(), {}),
      cs(100, 5), cs(100, 12), cs(200, 3),
      { ...asst("bb", "m2", [{ type: "text", text: "y" }]), timestamp: "2025-02-01T00:00:00.000Z" },
      cs(200, 7),
      { ...asst("ccc", "m3", [{ type: "text", text: "z" }]), timestamp: "2025-03-01T00:00:00.000Z" },
    ]);
    const r = meta.reportedCost!;
    expect(r.costUsd).toBeCloseTo(19);
    expect(r.segments).toBe(2);
    expect(r.apiDurationMs).toBeCloseTo(190);
    expect(r.linesAdded).toBe(19);
    expect(r.linesRemoved).toBe(2);
    expect(r.coveredThrough).toBe("2025-02-01T00:00:00.000Z");
    expect(r.windows).toEqual([
      { start: "1970-01-01T00:00:00.100Z", coveredThrough: "2025-01-01T00:00:01.000Z" },
      { start: "1970-01-01T00:00:00.200Z", coveredThrough: "2025-02-01T00:00:00.000Z" },
    ]);
    expect(r.byModel["claude-opus-5-5"]).toEqual({ costUsd: 19, inputTokens: 2, outputTokens: 4, cacheReadTokens: 6, cacheWriteTokens: 8 });
  });

  test("cost-state crash gap: turns after a crashed segment's last flush stay unreported", async () => {
    const cs = (startTime: string, cost: number) => ({
      type: "cost-state", sessionId: "sess", startTime: Date.parse(startTime), totalCostUSD: cost,
      modelUsage: { "claude-sonnet-5-5": { costUSD: cost } },
    });
    const at = (uuid: string, timestamp: string) => ({ ...asst(uuid, "m-" + uuid, [{ type: "text", text: "x" }]), timestamp });
    const { turns, meta } = await parse([
      at("a1", "2025-01-01T01:00:00.000Z"),
      cs("2025-01-01T00:00:00.000Z", 1),
      at("a2", "2025-01-01T02:00:00.000Z"), // process A crashed before flushing this turn
      at("b1", "2025-01-02T01:00:00.000Z"),
      cs("2025-01-02T00:00:00.000Z", 2),
    ]);
    const r = meta.reportedCost!;
    expect(r.segments).toBe(2);
    expect(r.coveredThrough).toBe("2025-01-02T01:00:00.000Z");
    const reported = Object.fromEntries(turns.map((t) => [t.uuid, isTurnReported(t.timestamp, r)]));
    expect(reported).toEqual({ a1: true, a2: false, b1: true });
  });

  test("cost-state restored by a later process: an unflushed process in between stays unreported", async () => {
    // Claude Code keeps startTime when a resumed process restores the last flushed cost-state, so one
    // startTime spans several processes. v2 exited without flushing: its turns are not in v3's total.
    const S = Date.parse("2025-01-01T00:00:00.000Z");
    const cs = (cost: number) => ({ type: "cost-state", sessionId: "sess", startTime: S, totalCostUSD: cost, modelUsage: { "claude-opus-5-5": { costUSD: cost } } });
    const at = (uuid: string, timestamp: string, version: string) => ({ ...asst(uuid, "m-" + uuid, [{ type: "text", text: "x" }]), timestamp, version });
    const { turns, meta } = await parse([
      at("v1a", "2025-01-01T01:00:00.000Z", "2.1.1"),
      cs(1),
      at("v1b", "2025-01-01T02:00:00.000Z", "2.1.1"), // same process, after its flush
      cs(2),
      cs(2), // duplicate flush at the same point: no new window
      at("v2a", "2025-01-02T01:00:00.000Z", "2.1.2"), // new process, never flushed
      at("v3a", "2025-01-03T01:00:00.000Z", "2.1.3"), // restores cs(2), flushes
      cs(3),
    ]);
    const r = meta.reportedCost!;
    expect(r.segments).toBe(1);
    expect(r.costUsd).toBe(3);
    expect(r.windows).toEqual([
      { start: "2025-01-01T00:00:00.000Z", coveredThrough: "2025-01-01T02:00:00.000Z" },
      { start: "2025-01-03T01:00:00.000Z", coveredThrough: "2025-01-03T01:00:00.000Z" },
    ]);
    const reported = Object.fromEntries(turns.map((t) => [t.uuid, isTurnReported(t.timestamp, r)]));
    expect(reported).toEqual({ v1a: true, v1b: true, v2a: false, v3a: true });
  });

  test("cost-state hasUnknownModelCost sets reportedCost.unknownModelCost", async () => {
    const cs = (flag?: boolean) => ({ type: "cost-state", sessionId: "sess", startTime: 100, totalCostUSD: 1, ...(flag === undefined ? {} : { hasUnknownModelCost: flag }) });
    expect((await parse([cs(true)])).meta.reportedCost!.unknownModelCost).toBe(true);
    expect((await parse([cs(false)])).meta.reportedCost!.unknownModelCost).toBe(false);
    expect((await parse([cs()])).meta.reportedCost!.unknownModelCost).toBe(false);
  });

  test("cost-state absent: reportedCost is null", async () => {
    const { meta } = await parse([asst("a", "m1", [{ type: "text", text: "hi" }])]);
    expect(meta.reportedCost).toBeNull();
  });
});


describe("parseFile thinking drops", () => {
  const drop = (requestId: string | undefined, kinds: unknown, extra: Record<string, unknown> = {}) => ({
    type: "attachment", uuid: "d-" + requestId, timestamp: "2025-01-01T00:01:00.000Z",
    attachment: {
      type: "thinking_drop", requestId, model: "claude-opus-5-5", querySource: "repl_main_thread",
      thinkingBlocksSent: 17, thinkingTurnsSent: 17,
      newlyDropped: { blockCount: 17, turnCount: 15, reason: "prefix_mismatch", reasonCounts: { prefix_mismatch: 17 } },
      clientChange: { kinds, firstChangedMessageIndex: 0 },
      ...extra,
    },
  });
  const rebuild = (uuid: string, requestId: string) => ({
    ...asst(uuid, "m-" + uuid, [{ type: "text", text: "x" }], usage({ cache_creation_input_tokens: 400_000, cache_read_input_tokens: 5 }),
      { model: "claude-opus-5-5", diagnostics: { cache_miss_reason: { type: "tools_changed" } } }),
    requestId,
  });

  test("joins drop to the rebuilding turn when the drop comes before it", async () => {
    const { turns, meta } = await parse([drop("req_1", "messagesHistoryChanged,systemPromptChanged"), rebuild("a", "req_1")]);
    const d = meta.thinkingDrops![0]!;
    expect(meta.thinkingDrops).toHaveLength(1);
    expect(d.changeKinds).toEqual(["messagesHistoryChanged", "systemPromptChanged"]);
    expect(d.blocksDropped).toBe(17);
    expect(d.turnsDropped).toBe(15);
    expect(d.blocksSent).toBe(17);
    expect(d.reason).toBe("prefix_mismatch");
    expect(d.turnUuid).toBe(turns[0]!.uuid);
    expect(d.cacheWriteTokens).toBe(400_000);
    expect(d.cacheReadTokens).toBe(5);
    expect(d.cacheWriteCost).toBeCloseTo(turns[0]!.cost.cacheWriteCost);
    expect(d.estWasteCost).toBeGreaterThan(0);
    expect(d.cacheMissReason).toBe("tools_changed");
  });

  test("joins when the drop comes after the turn, via the deduped message.id turn; kinds none -> []", async () => {
    const second = { ...rebuild("bb", "req_2"), message: { ...rebuild("bb", "req_2").message, id: "m-a" } };
    const { turns, meta } = await parse([rebuild("a", "req_other"), second, drop("req_2", "none")]);
    expect(turns).toHaveLength(1);
    const d = meta.thinkingDrops![0]!;
    expect(d.changeKinds).toEqual([]);
    expect(d.turnUuid).toBe("a");
    expect(d.cacheWriteTokens).toBe(400_000);
  });

  test("unjoined drop keeps zeros and nulls; array kinds tolerated", async () => {
    const { meta } = await parse([drop("req_missing", ["toolsChanged"]), drop(undefined, undefined, { newlyDropped: undefined })]);
    expect(meta.thinkingDrops).toHaveLength(2);
    const [a, b] = meta.thinkingDrops!;
    expect(a!.changeKinds).toEqual(["toolsChanged"]);
    expect(a!.turnUuid).toBeNull();
    expect(a!.cacheWriteTokens).toBe(0);
    expect(a!.estWasteCost).toBe(0);
    expect(a!.cacheMissReason).toBeNull();
    expect(b!.blocksDropped).toBe(0);
    expect(b!.changeKinds).toEqual([]);
  });

  test("emptyMeta default is empty list", async () => {
    const { meta } = await parse([asst("a", "m1", [{ type: "text", text: "hi" }])]);
    expect(meta.thinkingDrops).toEqual([]);
  });
});


describe("parseFile latency", () => {
  const at = (sec: number) => new Date(Date.UTC(2025, 0, 1, 0, 0, 0) + sec * 1000).toISOString();
  const aLine = (uuid: string, ts: string, block: unknown, extra: Record<string, unknown> = {}) =>
    ({ ...asst(uuid, "m-" + uuid, [block]), timestamp: ts, ...extra });
  const result = (id: string, ts: string) => ({
    type: "user", uuid: "r-" + id, timestamp: ts,
    message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
  });

  test("sums thinking and tool-input stream durations per block line", async () => {
    const { meta } = await parse([
      aLine("a", at(0), { type: "thinking" }, { thinkingDurationMs: 1500 }),
      aLine("b", at(1), { type: "thinking" }, { thinkingDurationMs: 500 }),
      aLine("c", at(2), { type: "tool_use", id: "t1", name: "Bash" }, { toolInputStreamMs: 700 }),
      aLine("d", at(3), { type: "text", text: "x" }),
    ]);
    expect(meta.latency!.main).toMatchObject({ thinkingMs: 2000, thinkingBlocks: 2, toolInputStreamMs: 700, toolInputStreams: 1 });
  });

  test("derives tool exec time per tool; ignores negative and >30min gaps", async () => {
    const { meta } = await parse([
      aLine("a", at(0), { type: "tool_use", id: "t1", name: "Bash" }),
      result("t1", at(4)),
      aLine("b", at(10), { type: "tool_use", id: "t2", name: "Bash" }),
      result("t2", at(16)),
      aLine("c", at(20), { type: "tool_use", id: "t3", name: "Read" }),
      result("t3", at(19)),
      aLine("d", at(30), { type: "tool_use", id: "t4", name: "Read" }),
      result("t4", at(30 + 31 * 60)),
      result("unknown-id", at(50)),
    ]);
    const l = meta.latency!.main;
    expect(l.toolExecMs).toBe(10_000);
    expect(l.toolExecWallMs).toBe(10_000);
    expect(l.toolExecCount).toBe(2);
    expect(l.toolExecIgnored).toBe(2);
    expect(l.toolExecByTool).toEqual({ Bash: { count: 2, totalMs: 10_000, maxMs: 6000 } });
  });

  test("parallel tool calls: summed exec overlaps, wall exec is the interval union", async () => {
    const { meta } = await parse([
      // Three calls issued together at t=0; results land at 4s, 10s, 10s.
      aLine("a", at(0), { type: "tool_use", id: "p1", name: "Read" }),
      aLine("a", at(0), { type: "tool_use", id: "p2", name: "Grep" }),
      aLine("a", at(0), { type: "tool_use", id: "p3", name: "Bash" }),
      result("p1", at(4)),
      { type: "user", uuid: "r-p23", timestamp: at(10), message: { content: [
        { type: "tool_result", tool_use_id: "p2", content: "ok" }, { type: "tool_result", tool_use_id: "p3", content: "ok" },
      ] } },
      // A later, separate call: 20s..25s.
      aLine("b", at(20), { type: "tool_use", id: "s1", name: "Bash" }),
      result("s1", at(25)),
    ]);
    const l = meta.latency!.main;
    expect(l.toolExecMs).toBe(4000 + 10_000 + 10_000 + 5000);
    expect(l.toolExecWallMs).toBe(10_000 + 5000);
    expect(l.toolExecCount).toBe(4);
  });

  test("subagent files accrue to the subagent bucket, not main", async () => {
    const { meta } = await parse([
      aLine("a", at(0), { type: "thinking" }, { thinkingDurationMs: 900 }),
      aLine("b", at(1), { type: "tool_use", id: "t1", name: "Read" }, { toolInputStreamMs: 100 }),
      result("t1", at(3)),
    ], true);
    expect(meta.latency!.main).toMatchObject({ thinkingMs: 0, toolExecMs: 0, toolExecWallMs: 0, toolExecCount: 0 });
    expect(meta.latency!.subagent).toMatchObject({ thinkingMs: 900, toolInputStreamMs: 100, toolExecMs: 2000, toolExecWallMs: 2000, toolExecCount: 1 });
  });
});

describe("parseFile timeline", () => {
  const user = (ts: string, promptId: string, content: unknown, extra: Record<string, unknown> = {}) => ({
    type: "user", uuid: "u" + ts, timestamp: ts, promptId, turnOrigin: "human", message: { content }, ...extra,
  });

  test("recap from away_summary, truncated", async () => {
    const { meta } = await parse([
      { type: "system", subtype: "away_summary", content: "x".repeat(2000), timestamp: "2025-01-01T01:00:00.000Z" },
    ]);
    const ev = meta.timeline!.filter((e) => e.kind === "recap");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.ts).toBe("2025-01-01T01:00:00.000Z");
    expect(ev[0]!.text!.length).toBeLessThanOrEqual(800);
  });

  test("title, custom title, agent name recorded on change only", async () => {
    const { meta } = await parse([
      { type: "user", uuid: "a", timestamp: "2025-01-01T00:00:00.000Z", message: { content: [] } },
      { type: "ai-title", aiTitle: "First" },
      { type: "ai-title", aiTitle: "First" },
      { type: "ai-title", aiTitle: "Second" },
      { type: "custom-title", customTitle: "Mine" },
      { type: "agent-name", agentName: "bob" },
    ]);
    const k = (kind: string) => meta.timeline!.filter((e) => e.kind === kind).map((e) => e.text);
    expect(k("title")).toEqual(["First", "Second"]);
    expect(k("custom_title")).toEqual(["Mine"]);
    expect(k("agent_name")).toEqual(["bob"]);
    expect(meta.timeline![0]!.ts).toBe("2025-01-01T00:00:00.000Z");
    expect(meta.aiTitle).toBe("First");
  });

  test("prompts: user-typed only, one per promptId, truncated, no tool results/meta/subagent", async () => {
    const lines = [
      user("2025-01-01T00:00:01.000Z", "p1", "y".repeat(500)),
      user("2025-01-01T00:00:02.000Z", "p1", "again"),
      user("2025-01-01T00:00:03.000Z", "p1", [{ type: "tool_result", tool_use_id: "t", content: "ok" }]),
      user("2025-01-01T00:00:04.000Z", "p2", "meta", { isMeta: true }),
      user("2025-01-01T00:00:05.000Z", "p3", [{ type: "text", text: "block text" }], { turnOrigin: "task-notification" }),
    ];
    const { meta } = await parse(lines);
    const p = meta.timeline!.filter((e) => e.kind === "prompt");
    expect(p.map((e) => e.promptId)).toEqual(["p1", "p3"]);
    expect(p[0]!.text!.length).toBeLessThanOrEqual(200);
    expect(p[0]!.origin).toBe("human");
    expect(p[1]!.text).toBe("block text");
    expect(p[1]!.origin).toBe("task_notification");
    const sub = await parse(lines, true);
    expect(sub.meta.timeline!.filter((e) => e.kind === "prompt")).toHaveLength(0);
  });

  test("compaction events referenced and segments from cost-state", async () => {
    const { meta } = await parse([
      { type: "system", subtype: "compact_boundary", timestamp: "2025-01-01T02:00:00.000Z", compactMetadata: { trigger: "auto", preTokens: 900, postTokens: 100, durationMs: 5 } },
      { type: "cost-state", startTime: Date.parse("2025-01-01T00:30:00.000Z"), totalCostUSD: 1 },
    ]);
    const c = meta.timeline!.find((e) => e.kind === "compaction")!;
    expect(c).toMatchObject({ ts: "2025-01-01T02:00:00.000Z", trigger: "auto", preTokens: 900, postTokens: 100 });
    expect(meta.timeline!.find((e) => e.kind === "segment")!.ts).toBe("2025-01-01T00:30:00.000Z");
    expect(meta.timeline!.map((e) => e.kind)).toEqual(["segment", "compaction"]);
  });
});
