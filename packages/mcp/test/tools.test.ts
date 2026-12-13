import { test, describe, beforeEach, afterEach, expect, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Isolate the analyzer cache db (artifact search reads it) from the real ~/.claude-analyzer.
vi.hoisted(() => {
  const { mkdtempSync: mk } = require("fs") as typeof import("fs");
  const { tmpdir: td } = require("os") as typeof import("os");
  const { join: j } = require("path") as typeof import("path");
  process.env.CLAUDE_ANALYZER_CACHE_DIR = mk(j(td(), "mcp-test-cache-"));
});
import { fmtTokens, cutoffDate, setCachedResult, registerTools } from "../src/tools.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  AnalysisResult,
  TurnRecord,
  SessionRecord,
  ProjectRecord,
  TokenUsage,
  CostBreakdown,
  SessionMeta,
  ClaudeMdSummary,
  GlobalSummary,
} from "@claude-analyzer/analyzer";

// ─── Mock MCP server ─────────────────────────────────────────────────────────

type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean };
type ToolHandler = (input: Record<string, unknown>) => Promise<ToolResult>;

class MockServer {
  private handlers = new Map<string, ToolHandler>();

  registerTool(name: string, _opts: unknown, handler: ToolHandler): void {
    this.handlers.set(name, handler);
  }

  async call(name: string, input: Record<string, unknown> = {}): Promise<ToolResult> {
    const h = this.handlers.get(name);
    if (!h) throw new Error(`Tool not registered: ${name}`);
    return h(input);
  }

  async text(name: string, input: Record<string, unknown> = {}): Promise<string> {
    return (await this.call(name, input)).content[0].text;
  }

  registered(): string[] {
    return [...this.handlers.keys()];
  }
}

// ─── Fixture factories ────────────────────────────────────────────────────────

const BASE_USAGE: TokenUsage = {
  input_tokens: 1000,
  output_tokens: 500,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 200,
};
const BASE_COST: CostBreakdown = {
  inputCost: 0.003,
  outputCost: 0.0075,
  cacheWriteCost: 0,
  cacheReadCost: 0.00006,
  totalCost: 0.01056,
};
const EMPTY_META: SessionMeta = {
  aiTitle: null,
  entrypoint: null,
  gitBranch: null,
  permissionMode: null,
  version: null,
  mcpTools: [],
  compactEvents: [],
  limitHitCount: 0,
  mcpToolCalls: {},
  hookInvocations: 0,
  hookErrors: 0,
  hookDurationMs: 0,
  queuedMessages: 0,
  apiErrorCount: 0,
  turnDurationsMs: [],
  toolCalls: {},
  toolErrors: {},
  permissionDenials: {},
  permissionDecisions: {},
  bashTimeouts: 0,
  bashLargeOutputs: 0,
  queuedSystemMessages: 0,
  queueAbsorbedMidTurn: 0,
};
const EMPTY_CLAUDE_MD: ClaudeMdSummary = {
  files: [],
  totalEstimatedTokens: 0,
  totalPerSessionCostUsd: 0,
};

function makeTurn(overrides: Partial<TurnRecord> = {}): TurnRecord {
  return {
    uuid: "turn-uuid-1",
    parentUuid: null,
    sessionId: "session-aabbccdd-1234-5678-abcd-000000000001",
    projectKey: "Users-test-git-myproject",
    timestamp: "2024-06-15T10:00:00.000Z",
    model: "claude-sonnet-4-6",
    usage: { ...BASE_USAGE },
    cost: { ...BASE_COST },
    isSubagent: false,
    agentId: null,
    sourceFile: "/fake/path.jsonl",
    messageId: null,
    thinkingTokens: 0,
    promptId: null,
    promptOrigin: null,
    toolUseCount: 0,
    effort: null,
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    sessionId: "session-aabbccdd-1234-5678-abcd-000000000001",
    projectKey: "Users-test-git-myproject",
    projectName: "myproject",
    firstTimestamp: "2024-06-15T10:00:00.000Z",
    lastTimestamp: "2024-06-15T11:00:00.000Z",
    turns: [makeTurn()],
    totals: { ...BASE_USAGE },
    totalCost: BASE_COST.totalCost,
    hasSubagents: false,
    subagentCount: 0,
    meta: { ...EMPTY_META },
    ...overrides,
  };
}

function makeProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  const session = makeSession();
  return {
    projectKey: "Users-test-git-myproject",
    projectName: "myproject",
    projectPath: "/Users/test/git/myproject",
    sessionCount: 1,
    sessions: [session],
    totals: { ...BASE_USAGE },
    totalCost: BASE_COST.totalCost,
    claudeMd: { ...EMPTY_CLAUDE_MD },
    limitHitCount: 0,
    ...overrides,
  };
}

function makeResult(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  const project = makeProject();
  const session = project.sessions[0];
  const turns = session.turns;

  return {
    projects: new Map([[project.projectKey, project]]),
    sessions: new Map([[session.sessionId, session]]),
    allTurns: turns,
    summary: {
      projectCount: 1,
      sessionCount: 1,
      turnCount: turns.length,
      totals: { ...BASE_USAGE },
      totalCost: BASE_COST.totalCost,
      byModel: {},
      dailyStats: [],
      limitHitCount: 0,
    } satisfies GlobalSummary,
    newFilesScanned: 0,
    subagents: [],
    ...overrides,
  };
}

// ─── fmtTokens ────────────────────────────────────────────────────────────────

describe("fmtTokens", () => {
  test("zero", () => expect(fmtTokens(0)).toBe("0"));
  test("under 1K", () => expect(fmtTokens(999)).toBe("999"));
  test("exactly 1K", () => expect(fmtTokens(1000)).toBe("1.0K"));
  test("1.5K", () => expect(fmtTokens(1500)).toBe("1.5K"));
  test("999.9K", () => expect(fmtTokens(999_900)).toBe("999.9K"));
  test("exactly 1M", () => expect(fmtTokens(1_000_000)).toBe("1.00M"));
  test("1.23M", () => expect(fmtTokens(1_234_567)).toBe("1.23M"));
  test("10M", () => expect(fmtTokens(10_000_000)).toBe("10.00M"));
});

// ─── cutoffDate ──────────────────────────────────────────────────────────────

describe("cutoffDate", () => {
  test("returns YYYY-MM-DD format", () => {
    expect(cutoffDate(7)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("7-day cutoff is in the past", () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(cutoffDate(7) < today).toBe(true);
  });

  test("0-day cutoff equals today", () => {
    expect(cutoffDate(0)).toBe(new Date().toISOString().slice(0, 10));
  });

  test("30-day cutoff is earlier than 7-day cutoff", () => {
    expect(cutoffDate(30) < cutoffDate(7)).toBe(true);
  });
});

// ─── Tool registration ────────────────────────────────────────────────────────

describe("registerTools", () => {
  test("registers exactly 26 tools", () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    expect(server.registered().length).toBe(26);
  });

  test("registers expected tool names, no forecast tool", () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const names = server.registered();
    expect(names).toContain("get_usage_summary");
    expect(names).toContain("get_project_breakdown");
    expect(names).toContain("get_session_list");
    expect(names).toContain("get_session_detail");
    expect(names).toContain("get_spend_trend");
    expect(names).toContain("get_model_breakdown");
    expect(names).toContain("get_session_quality");
    expect(names).toContain("get_compaction_stats");
    expect(names).toContain("get_context_limit_stats");
    expect(names).toContain("get_active_sessions");
    expect(names).toContain("get_efficiency_insights");
    expect(names).toContain("get_productivity_roi");
    expect(names).toContain("refresh_cache");
    expect(names).toContain("get_cost_reconciliation");
    expect(names).toContain("get_subagent_analytics");
    expect(names).toContain("get_memory_overview");
    expect(names).toContain("get_long_term_history");
    expect(names).toContain("get_code_churn");
    expect(names).toContain("get_api_request_stats");
    expect(names).toContain("get_recommendations");
    expect(names).toContain("get_skill_analytics");
    expect(names).toContain("get_context_tax");
    expect(names).toContain("get_artifact_analytics");
    expect(names).toContain("get_background_tasks");
    expect(names).toContain("search_prompt_history");
    expect(names).toContain("search_artifacts");
    expect(names).not.toContain("get_cost_forecast");
  });
});

// ─── get_usage_summary ────────────────────────────────────────────────────────

describe("get_usage_summary", () => {
  let server: MockServer;

  beforeEach(() => {
    server = new MockServer();
    registerTools(server as unknown as McpServer);
    setCachedResult(makeResult());
  });

  test("shows session and turn counts", async () => {
    const text = await server.text("get_usage_summary", { days: 0 });
    expect(text).toMatch(/Sessions:\s+1/);
    expect(text).toMatch(/API turns.*:\s+1/);
  });

  test("shows estimated cost", async () => {
    expect(await server.text("get_usage_summary", { days: 0 })).toMatch(/Estimated cost/);
  });

  test("shows all token categories", async () => {
    const text = await server.text("get_usage_summary", { days: 0 });
    expect(text).toMatch(/Input:/);
    expect(text).toMatch(/Output:/);
    expect(text).toMatch(/Cache write:/);
    expect(text).toMatch(/Cache read:/);
  });

  test("days=0 includes all turns regardless of age", async () => {
    const result = makeResult();
    result.allTurns.push(makeTurn({ uuid: "old", timestamp: "2020-01-01T00:00:00.000Z" }));
    setCachedResult(result);

    expect(await server.text("get_usage_summary", { days: 0 })).toMatch(/API turns.*:\s+2/);
  });

  test("project filter narrows to matching turns", async () => {
    const result = makeResult();
    result.allTurns.push(makeTurn({ uuid: "other", projectKey: "Users-work-git-otherproject", sessionId: "session-other" }));
    setCachedResult(result);

    expect(await server.text("get_usage_summary", { days: 0, project: "myproject" })).toMatch(/API turns.*:\s+1/);
  });

  test("no-match filter returns no-data message", async () => {
    expect(await server.text("get_usage_summary", { days: 0, project: "nonexistent-xyz" })).toMatch(/No data found/);
  });

  test("scope label shows project name when filtered", async () => {
    expect(await server.text("get_usage_summary", { days: 0, project: "myproject" })).toMatch(/project: myproject/);
  });

  test("scope label shows all projects when unfiltered", async () => {
    expect(await server.text("get_usage_summary", { days: 0 })).toMatch(/all projects/);
  });
});

// ─── get_project_breakdown ───────────────────────────────────────────────────

describe("get_project_breakdown", () => {
  let server: MockServer;

  beforeEach(() => {
    server = new MockServer();
    registerTools(server as unknown as McpServer);

    const proj1 = makeProject({ projectKey: "proj-a", projectName: "alpha", totalCost: 5.0, sessions: [], sessionCount: 3 });
    const proj2 = makeProject({ projectKey: "proj-b", projectName: "beta", totalCost: 2.0, sessions: [], sessionCount: 10 });

    setCachedResult(makeResult({
      projects: new Map([["proj-a", proj1], ["proj-b", proj2]]),
      allTurns: [],
    }));
  });

  test("lists both projects", async () => {
    const text = await server.text("get_project_breakdown", { sort_by: "cost", limit: 10 });
    expect(text).toMatch(/alpha/);
    expect(text).toMatch(/beta/);
  });

  test("sort by cost: higher cost first", async () => {
    const text = await server.text("get_project_breakdown", { sort_by: "cost", limit: 10 });
    expect(text.indexOf("alpha")).toBeLessThan(text.indexOf("beta"));
  });

  test("sort by sessions: more sessions first", async () => {
    const text = await server.text("get_project_breakdown", { sort_by: "sessions", limit: 10 });
    expect(text.indexOf("beta")).toBeLessThan(text.indexOf("alpha"));
  });

  test("limit restricts output", async () => {
    const text = await server.text("get_project_breakdown", { sort_by: "cost", limit: 1 });
    expect(text).toMatch(/top 1/);
    expect(text).not.toContain("beta");
  });

  test("header shows sort_by field", async () => {
    expect(await server.text("get_project_breakdown", { sort_by: "tokens", limit: 10 })).toMatch(/sorted by tokens/);
  });

  test("CLAUDE.md line shown when files present", async () => {
    const proj = makeProject({
      projectKey: "proj-c",
      projectName: "gamma",
      claudeMd: {
        files: [{ filePath: "/p/CLAUDE.md", relativePath: "CLAUDE.md", sizeBytes: 100, estimatedTokens: 200, perSessionCostUsd: 0.0006 }],
        totalEstimatedTokens: 200,
        totalPerSessionCostUsd: 0.0006,
      },
    });
    setCachedResult(makeResult({ projects: new Map([["proj-c", proj]]), allTurns: [] }));

    expect(await server.text("get_project_breakdown", { sort_by: "cost", limit: 10 })).toMatch(/CLAUDE\.md/);
  });
});

// ─── get_session_list ────────────────────────────────────────────────────────

describe("get_session_list", () => {
  let server: MockServer;

  beforeEach(() => {
    server = new MockServer();
    registerTools(server as unknown as McpServer);

    const s1 = makeSession({ sessionId: "aaaa0001-1234-5678-abcd-000000000001", lastTimestamp: "2024-06-15T11:00:00.000Z", totalCost: 0.05 });
    const s2 = makeSession({
      sessionId: "bbbb0002-1234-5678-abcd-000000000002",
      lastTimestamp: "2024-06-10T08:00:00.000Z",
      totalCost: 0.20,
      turns: [makeTurn({ uuid: "t2", sessionId: "bbbb0002-1234-5678-abcd-000000000002" })],
    });
    const project = makeProject({ sessions: [s1, s2], sessionCount: 2 });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]) }));
  });

  test("project not found returns error message with available list", async () => {
    const text = await server.text("get_session_list", { project: "definitely-not-a-project", sort_by: "date", limit: 20 });
    expect(text).toMatch(/not found/);
    expect(text).toMatch(/Available/);
  });

  test("found project shows both sessions", async () => {
    const text = await server.text("get_session_list", { project: "myproject", sort_by: "date", limit: 20 });
    expect(text).toMatch(/Sessions for myproject/);
    expect(text).toContain("aaaa0001");
    expect(text).toContain("bbbb0002");
  });

  test("sort by date: newer session first", async () => {
    const text = await server.text("get_session_list", { project: "myproject", sort_by: "date", limit: 20 });
    expect(text.indexOf("aaaa0001")).toBeLessThan(text.indexOf("bbbb0002"));
  });

  test("sort by cost: higher cost first", async () => {
    const text = await server.text("get_session_list", { project: "myproject", sort_by: "cost", limit: 20 });
    expect(text.indexOf("bbbb0002")).toBeLessThan(text.indexOf("aaaa0001"));
  });

  test("limit cuts session list", async () => {
    expect(await server.text("get_session_list", { project: "myproject", sort_by: "date", limit: 1 })).toMatch(/showing 1/);
  });

  test("partial project name matches case-insensitively", async () => {
    expect(await server.text("get_session_list", { project: "MYPROJ", sort_by: "date", limit: 20 })).toMatch(/Sessions for myproject/);
  });

  test("subagent indicator shown when present", async () => {
    const sWithSub = makeSession({ sessionId: "cccc0003-0000-0000-0000-000000000003", hasSubagents: true, subagentCount: 2 });
    const project = makeProject({ sessions: [sWithSub], sessionCount: 1 });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]) }));

    expect(await server.text("get_session_list", { project: "myproject", sort_by: "date", limit: 20 })).toMatch(/subagent/);
  });
});

// ─── get_session_detail ──────────────────────────────────────────────────────

describe("get_session_detail timeline", () => {
  test("shows recaps, titles and prompt count only", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const session = makeSession({
      sessionId: "tl-session-0001",
      meta: { ...EMPTY_META, timeline: [
        { ts: "2025-01-01T00:00:00.000Z", kind: "prompt", promptId: "p1", text: "SECRETPROMPT" },
        { ts: "2025-01-01T00:01:00.000Z", kind: "title", text: "My title" },
        { ts: "2025-01-01T01:00:00.000Z", kind: "recap", text: "Recap body" },
      ] },
    });
    const project = makeProject({ sessions: [session], sessionCount: 1 });
    setCachedResult(makeResult({ sessions: new Map([[session.sessionId, session]]), projects: new Map([[project.projectKey, project]]) }));
    const text = await server.text("get_session_detail", { session_id: "tl-session-0001", include_turns: false });
    expect(text).toContain("Timeline: 1 prompts");
    expect(text).toContain("title: My title");
    expect(text).toContain("recap: Recap body");
    expect(text).not.toContain("SECRETPROMPT");
  });
});

describe("get_session_detail", () => {
  let server: MockServer;
  const sessionId = "session-aabbccdd-1234-5678-abcd-000000000001";

  beforeEach(() => {
    server = new MockServer();
    registerTools(server as unknown as McpServer);
    setCachedResult(makeResult());
  });

  test("session not found returns isError=true", async () => {
    const result = await server.call("get_session_detail", { session_id: "nonexistent-id", include_turns: false });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/not found/);
  });

  test("full session ID match returns detail", async () => {
    const text = await server.text("get_session_detail", { session_id: sessionId, include_turns: false });
    expect(text).toMatch(/Session:/);
    expect(text).toContain(sessionId);
  });

  test("prefix (first 8 chars) match works", async () => {
    const text = await server.text("get_session_detail", { session_id: sessionId.slice(0, 8), include_turns: false });
    expect(text).toContain(sessionId);
  });

  test("shows project name", async () => {
    expect(await server.text("get_session_detail", { session_id: sessionId, include_turns: false })).toMatch(/Project: myproject/);
  });

  test("shows all token breakdown fields", async () => {
    const text = await server.text("get_session_detail", { session_id: sessionId, include_turns: false });
    expect(text).toMatch(/Token Breakdown/);
    expect(text).toMatch(/Input:/);
    expect(text).toMatch(/Output:/);
    expect(text).toMatch(/Cache write:/);
    expect(text).toMatch(/Cache read:/);
  });

  test("shows estimated cost", async () => {
    expect(await server.text("get_session_detail", { session_id: sessionId, include_turns: false })).toMatch(/Estimated Cost/);
  });

  test("include_turns=false: no per-turn table", async () => {
    expect(await server.text("get_session_detail", { session_id: sessionId, include_turns: false })).not.toContain("Per-Turn Breakdown");
  });

  test("include_turns=true: per-turn table present", async () => {
    const text = await server.text("get_session_detail", { session_id: sessionId, include_turns: true });
    expect(text).toMatch(/Per-Turn Breakdown/);
    expect(text).toMatch(/Turn.*Time.*Model/);
  });

  test("shows subagent count when present", async () => {
    const session = makeSession({
      sessionId,
      hasSubagents: true,
      subagentCount: 3,
      turns: [makeTurn({ uuid: "t1", isSubagent: false }), makeTurn({ uuid: "t2", isSubagent: true, agentId: "agent-1" })],
    });
    setCachedResult(makeResult({ sessions: new Map([[sessionId, session]]) }));

    expect(await server.text("get_session_detail", { session_id: sessionId, include_turns: false })).toMatch(/3 subagent/);
  });

  test("shows cache hit rate", async () => {
    expect(await server.text("get_session_detail", { session_id: sessionId, include_turns: false })).toMatch(/cache hit rate/);
  });
});

// ─── efficiency / model / detail additions ───────────────────────────────────

describe("get_efficiency_insights new sections", () => {
  test("omits new sections when no data", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    setCachedResult(makeResult());
    const text = await server.text("get_efficiency_insights", {});
    expect(text).not.toMatch(/Turn Duration|Thinking Tokens|Tool Reliability|Permission Denials|API Errors/);
  });

  test("renders new sections when data present", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const session = makeSession({
      turns: [makeTurn({ thinkingTokens: 100 })],
      meta: {
        ...EMPTY_META,
        apiErrorCount: 2,
        turnDurationsMs: [1000, 3000, 5000],
        toolCalls: { Bash: 10, Read: 5 },
        toolErrors: { Bash: 2 },
        permissionDenials: { "user-rejected": 3 },
      },
    });
    setCachedResult(makeResult({ sessions: new Map([[session.sessionId, session]]), allTurns: session.turns }));
    const text = await server.text("get_efficiency_insights", {});
    expect(text).toMatch(/Turn Duration/);
    expect(text).toMatch(/Thinking Tokens/);
    expect(text).toMatch(/Tool Reliability/);
    expect(text).toMatch(/Bash/);
    expect(text).toMatch(/Permission Denials/);
    expect(text).toMatch(/API Errors/);
  });
});

describe("get_efficiency_insights prompt/context/permission sections", () => {
  test("renders context, prompt, origin, effort, permission, bash, queue sections", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const turns = [
      makeTurn({ uuid: "a", promptId: "p1", promptOrigin: "human", toolUseCount: 2, effort: "high" }),
      makeTurn({ uuid: "b", promptId: "p2", promptOrigin: "scheduled", toolUseCount: 1, effort: "low" }),
    ];
    const session = makeSession({
      turns,
      meta: {
        ...EMPTY_META,
        toolCalls: { Bash: 4 },
        bashTimeouts: 1,
        bashLargeOutputs: 2,
        queuedMessages: 3,
        queuedSystemMessages: 5,
        queueAbsorbedMidTurn: 1,
        permissionDecisions: { auto: 6, manual: 3, rejected: 1 },
      },
    });
    setCachedResult(makeResult({ sessions: new Map([[session.sessionId, session]]), allTurns: turns }));
    const text = await server.text("get_efficiency_insights", {});
    expect(text).toMatch(/Context Size/);
    expect(text).toMatch(/Cost per Prompt/);
    expect(text).toMatch(/Spend by Origin/);
    expect(text).toMatch(/scheduled/);
    expect(text).toMatch(/task_notification = background task finished/);
    expect(text).toMatch(/Spend by Effort Level/);
    expect(text).toMatch(/high/);
    expect(text).toMatch(/User-typed queued: 3/);
    expect(text).toMatch(/System messages queued: 5\s+absorbed mid-turn: 1/);
    expect(text).toMatch(/Bash Health/);
    expect(text).toMatch(/outputs too large to keep inline/);
  });

  test("omits new sections when no prompt data", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    setCachedResult(makeResult());
    const text = await server.text("get_efficiency_insights", {});
    expect(text).not.toMatch(/Cost per Prompt|Bash Health|── Permissions/);
  });
});

describe("get_model_breakdown simulator", () => {
  test("compares current models and flags unknown pricing", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const turns = [makeTurn({ uuid: "a", model: "claude-sonnet-5-5" }), makeTurn({ uuid: "b", model: "claude-mystery-9" })];
    const session = makeSession({ turns });
    setCachedResult(makeResult({ sessions: new Map([[session.sessionId, session]]), allTurns: turns }));
    const text = await server.text("get_model_breakdown", {});
    for (const m of ["haiku-5-5", "sonnet-5-5", "opus-5-5", "fable-5-2"]) expect(text).toContain(m);
    expect(text).toMatch(/mystery-9 \(estimated pricing\)/);
    expect(text).not.toMatch(/4-6/);
  });
});

describe("labels and session detail meta", () => {
  test("usage summary says API turns", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    setCachedResult(makeResult());
    const text = await server.text("get_usage_summary", {});
    expect(text).toMatch(/API turns/);
    expect(text).not.toMatch(/prompts/);
  });

  test("session detail shows API errors and median duration", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const session = makeSession({ meta: { ...EMPTY_META, apiErrorCount: 4, turnDurationsMs: [2000, 4000, 6000] } });
    setCachedResult(makeResult({ sessions: new Map([[session.sessionId, session]]) }));
    const text = await server.text("get_session_detail", { session_id: session.sessionId });
    expect(text).toMatch(/API errors: 4/);
    expect(text).toMatch(/median: 4\.0s|median:? *4\.0s/i);
  });
});

// ─── get_cost_reconciliation ─────────────────────────────────────────────────

describe("get_cost_reconciliation", () => {
  const reported = (costUsd: number) => ({
    costUsd, apiDurationMs: 0, toolDurationMs: 0, wallDurationMs: 0, linesAdded: 0, linesRemoved: 0,
    segments: 2, coveredThrough: null, windows: [],
    byModel: { "claude-sonnet-4-6": { costUsd, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  });

  test("no reported cost: explains why", async () => {
    setCachedResult(makeResult());
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_cost_reconciliation", { days: 0 });
    expect(text).toContain("No sessions with Claude Code cost reports");
  });

  test("reports totals, per-model and drifting sessions", async () => {
    const session = makeSession({ meta: { ...EMPTY_META, aiTitle: "Drifty", reportedCost: reported(0.02) } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_cost_reconciliation", { days: 0 });
    expect(text).toContain("Sessions compared:  1");
    expect(text).toContain("claude-sonnet-4-6");
    expect(text).toContain("Drifty");
    expect(text).toContain("-47.2%");
  });
});

// ─── get_subagent_analytics ──────────────────────────────────────────────────

describe("get_subagent_analytics", () => {
  const info = (o: Record<string, unknown>) => ({
    sessionId: "aaaa0001-1234-5678-abcd-000000000001", projectKey: "-Users-x-git-proj", projectName: "proj",
    agentId: "agent-1", agentType: "general-purpose", description: "Do a thing", requestedModel: "sonnet",
    pickedEffortModel: null, requestShape: "background", isBuiltIn: true, finished: true,
    actualModels: ["claude-sonnet-4-6"], turns: 2, cost: 1, tokens: 100,
    firstTimestamp: "2024-06-15T10:00:00.000Z", lastTimestamp: "2024-06-15T10:05:00.000Z", modelMismatch: false, ...o,
  });

  test("empty", async () => {
    setCachedResult(makeResult());
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    expect(await server.text("get_subagent_analytics", { days: 0 })).toContain("No subagents");
  });

  test("totals, mismatch and no-finished-flag", async () => {
    setCachedResult(makeResult({ subagents: [
      info({}),
      info({ agentId: "agent-2", description: "Mismatched", requestedModel: "opus", modelMismatch: true, finished: null, cost: 2 }),
    ] as never }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_subagent_analytics", { days: 0 });
    expect(text).toContain("Subagents:  2");
    expect(text).toContain("general-purpose");
    expect(text).toContain("mismatches (requested model not among models used): 1");
    expect(text).toContain("No finished flag");
    expect(text).toContain("Mismatched");
  });
});

// ─── get_memory_overview ─────────────────────────────────────────────────────

describe("get_memory_overview", () => {
  test("lists projects with memory, types, and issues; drills into one project", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    const root = mkdtempSync(join(tmpdir(), "mcp-mem-"));
    const mem = join(root, "-Users-test-git-alpha", "memory");
    mkdirSync(mem, { recursive: true });
    writeFileSync(join(mem, "a.md"), "---\nname: a\ndescription: First rule\nmetadata:\n  type: feedback\n---\nSee [[nope]]\n");
    writeFileSync(join(mem, "MEMORY.md"), "- [A](a.md) — first\n");
    mkdirSync(join(root, "-Users-test-git-empty"));
    const prev = process.env.CLAUDE_DATA_DIR;
    process.env.CLAUDE_DATA_DIR = root;
    try {
      const server = new MockServer();
      registerTools(server as unknown as McpServer);
      const all = await server.text("get_memory_overview");
      expect(all).toContain("alpha");
      expect(all).not.toContain("empty");
      expect(all).toContain("feedback 1");
      expect(all).toContain("1 dead link");
      const one = await server.text("get_memory_overview", { project: "alpha" });
      expect(one).toContain("First rule");
      expect(one).toContain("a → [[nope]]");
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_DATA_DIR; else process.env.CLAUDE_DATA_DIR = prev;
      rmSync(root, { recursive: true, force: true });
    }
  });
});


describe("get_efficiency_insights thinking drops section", () => {
  test("renders thinking drops & cache rebuilds", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const session = makeSession({
      turns: [makeTurn({})],
      meta: {
        ...EMPTY_META,
        thinkingDrops: [{
          timestamp: "2025-01-01T00:00:00.000Z", model: "claude-opus-5-5", querySource: null, reason: "prefix_mismatch",
          reasonCounts: {}, blocksDropped: 17, turnsDropped: 17, blocksSent: 17, changeKinds: ["systemPromptChanged"],
          turnUuid: "u", cacheWriteTokens: 400_000, cacheReadTokens: 0, cacheWriteCost: 2, estWasteCost: 1.8, cacheMissReason: null,
        }],
      },
    });
    setCachedResult(makeResult({ sessions: new Map([[session.sessionId, session]]), allTurns: session.turns }));
    const text = await server.text("get_efficiency_insights", {});
    expect(text).toMatch(/Thinking drops & cache rebuilds/);
    expect(text).toMatch(/Events:\s+1/);
    expect(text).toMatch(/systemPromptChanged/);
  });
});


describe("get_efficiency_insights latency section", () => {
  test("renders latency breakdown", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const session = makeSession({
      turns: [makeTurn({})],
      meta: {
        ...EMPTY_META,
        turnDurationsMs: [3_600_000],
        latency: {
          main: {
            thinkingMs: 900_000, thinkingBlocks: 3, toolInputStreamMs: 360_000, toolInputStreams: 2, toolExecMs: 2_400_000, toolExecWallMs: 1_800_000, toolExecCount: 4, toolExecIgnored: 1,
            toolExecByTool: { Bash: { count: 4, totalMs: 2_400_000, maxMs: 900_000 } },
          },
          subagent: {
            thinkingMs: 7_200_000, thinkingBlocks: 9, toolInputStreamMs: 0, toolInputStreams: 0, toolExecMs: 600_000, toolExecWallMs: 600_000, toolExecCount: 2, toolExecIgnored: 0,
            toolExecByTool: {},
          },
        },
      },
    });
    setCachedResult(makeResult({ sessions: new Map([[session.sessionId, session]]), allTurns: session.turns }));
    const text = await server.text("get_efficiency_insights", {});
    expect(text).toMatch(/Latency breakdown/);
    expect(text).toMatch(/Thinking:.*25%/);
    expect(text).toMatch(/Tool execution:.*50%/);
    expect(text).toMatch(/Subagent time \(runs in parallel/);
    expect(text).toMatch(/Bash/);
  });
});

// ─── get_code_churn ──────────────────────────────────────────────────────────

describe("get_code_churn your edits", () => {
  test("reports touch-up share and time after Claude", async () => {
    const fileChurn = [{ path: "src/a.ts", edits: 1, prompts: [], snapshots: 0, reverts: 0, editTs: ["2024-06-15T10:00:00.000Z"] }];
    const humanEdits = [{ path: "src/a.ts", count: 3, shellCount: 1, outsideCount: 2, firstTs: "2024-06-15T10:06:00.000Z", lastTs: "2024-06-15T10:07:00.000Z", firstOutsideTs: "2024-06-15T10:06:00.000Z" }];
    const session = makeSession({ turns: [makeTurn()], meta: { ...EMPTY_META, fileChurn, humanEdits } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_code_churn", { days: 0 });
    expect(text).toContain("You touched up 1 of 1 files Claude edited (100.0%)");
    expect(text).toContain("median 6.0m");
    expect(text).toContain("a further 1 changes in 1 files came from Claude's own shell/git commands");
  });
});

// ─── get_context_tax ─────────────────────────────────────────────────────────

describe("get_context_tax", () => {
  test("reports sources, kinds and per-prompt overhead", async () => {
    const turns = [makeTurn({ promptId: "p1" }), makeTurn({ promptId: "p1" })];
    const contextInjections = [
      { ts: [946684800], count: 1, kind: "mcp" as const, name: "claude-artifacts", event: "", chars: 3500, agentId: null },
      { ts: [946684800], count: 1, kind: "hook" as const, name: "superpowers@market", event: "UserPromptSubmit", chars: 350, agentId: null },
    ];
    const session = makeSession({ turns, meta: { ...EMPTY_META, contextInjections } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_context_tax", { days: 0 });
    expect(text).toContain("mcp: claude-artifacts");
    expect(text).toContain("hook: superpowers@market (UserPromptSubmit)");
    expect(text).toContain("Tokens injected");
  });

  test("no sessions in scope", async () => {
    setCachedResult(makeResult());
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    expect(await server.text("get_context_tax", { days: 0, project: "zzz-none" })).toContain("No sessions");
  });
});

// ─── get_skill_analytics ─────────────────────────────────────────────────────

describe("get_skill_analytics", () => {
  test("reports invocations, plugin rollup, listing overhead and unused skills", async () => {
    const turn = makeTurn({ promptId: "p1" });
    const skills = {
      invocations: [{ ts: "2024-06-15T10:00:00.000Z", skill: "superpowers:brainstorming", plugin: "superpowers", promptId: "p1", source: "tool" as const }],
      listing: { events: 1, initialEvents: 1, chars: 3500, maxChars: 3500, maxSkillCount: 2, names: ["superpowers:brainstorming", "superpowers:writing-plans"] },
    };
    const session = makeSession({ turns: [turn], meta: { ...EMPTY_META, skills } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_skill_analytics", { days: 0 });
    expect(text).toContain("superpowers:brainstorming");
    expect(text).toMatch(/superpowers\s+1 calls\s+1\/2 skills used/);
    expect(text).toContain("1.0K tokens");
    expect(text).toContain("superpowers:writing-plans");
  });

  test("no sessions in scope", async () => {
    setCachedResult(makeResult());
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    expect(await server.text("get_skill_analytics", { days: 0, project: "zzz-none" })).toContain("No sessions");
  });
});

describe("get_artifact_analytics", () => {
  test("reports versions and producing-prompt cost", async () => {
    const turn = makeTurn({ promptId: "p1" });
    const artifacts = [{ slug: "11111111-2222-3333-4444-555555555555", title: "My Report", firstTs: "2024-06-15T10:00:00.000Z", lastTs: "2024-06-15T10:05:00.000Z", versions: 2, actions: { publish: 1, edit: 1 }, promptIds: ["p1"] }];
    const session = makeSession({ turns: [turn], meta: { ...EMPTY_META, artifacts } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_artifact_analytics", { days: 0 });
    expect(text).toContain("My Report");
    expect(text).toMatch(/1 artifacts?|Artifacts:\s+1, 2 versions/);
    expect(text).toContain("publish:1");
  });

  test("no sessions in scope", async () => {
    setCachedResult(makeResult());
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    expect(await server.text("get_artifact_analytics", { days: 0, project: "zzz-none" })).toContain("No sessions");
  });
});

describe("search_artifacts", () => {
  test("lists and searches artifacts by title, with guards", async () => {
    const turn = makeTurn({ promptId: "p1" });
    const artifacts = [{ slug: "11111111-2222-3333-4444-555555555555", title: "Zebra Report", firstTs: "2024-06-15T10:00:00.000Z", lastTs: "2024-06-15T10:05:00.000Z", versions: 2, actions: { publish: 2 }, promptIds: ["p1"] }];
    const session = makeSession({ turns: [turn], meta: { ...EMPTY_META, artifacts } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const all = await server.text("search_artifacts", { query: "", regex: false, has_content: false, days: 0, limit: 10 });
    expect(all).toContain("1 match");
    expect(all).toContain("11111111-2222-3333-4444-555555555555");
    expect(await server.text("search_artifacts", { query: "11111111", regex: false, has_content: false, days: 0, limit: 10 })).toContain("1 match");
    expect(await server.text("search_artifacts", { query: "nothing-here", regex: false, has_content: false, days: 0, limit: 10 })).toContain("No matching artifacts");
    expect(await server.text("search_artifacts", { query: "(a+)+", regex: true, has_content: false, days: 0, limit: 10 })).toContain("nested quantifiers");
  });
});

describe("get_background_tasks", () => {
  test("reports tasks and scheduled prompt cost", async () => {
    process.env.CLAUDE_JOBS_DIR = "/nonexistent-jobs-dir";
    const turn = makeTurn({ promptId: "p1", promptOrigin: "task_notification" });
    const backgroundTasks = [
      { id: "a", kind: "shell", status: "completed", durationMs: 4000 },
      { id: "b", kind: "agent", status: "failed", durationMs: 9000 },
    ];
    const session = makeSession({ turns: [turn], meta: { ...EMPTY_META, backgroundTasks, scheduledFires: [{ ts: "2024-06-15T10:00:00.000Z", taskId: "job1" }] } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_background_tasks", { days: 0 });
    delete process.env.CLAUDE_JOBS_DIR;
    expect(text).toContain("success rate 50%");
    expect(text).toContain("Task-notification prompts: 1");
    expect(text).toContain("job1");
    expect(text).toContain("shell");
  });

  test("no sessions in scope", async () => {
    setCachedResult(makeResult());
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    expect(await server.text("get_background_tasks", { days: 0, project: "zzz-none" })).toContain("No sessions");
  });
});

describe("get_context_limit_stats instruction loads", () => {
  test("shows actual loads vs disk estimate, and fallback without logs", async () => {
    const instructionLoads = [
      { ts: "2024-06-15T10:00:00.000Z", path: "/proj/CLAUDE.md", kind: "CLAUDE.md" as const, scope: "project" as const, chars: 3500, tokens: 1000, trigger: "initial" as const, isSubagent: false, count: 1 },
      { ts: "2024-06-15T10:05:00.000Z", path: "/proj/sub/CLAUDE.md", kind: "CLAUDE.md" as const, scope: "nested" as const, chars: 700, tokens: 200, trigger: "nested" as const, isSubagent: false, count: 1 },
    ];
    const session = makeSession({ turns: [makeTurn()], meta: { ...EMPTY_META, instructionLoads } });
    const project = makeProject({ sessions: [session] });
    setCachedResult(makeResult({ projects: new Map([[project.projectKey, project]]), sessions: new Map([[session.sessionId, session]]) }));
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_context_limit_stats", {});
    expect(text).toContain("Actual instruction loads");
    expect(text).toContain("By trigger: initial 1, nested 1");
    expect(text).toMatch(/actual 1\.2K tok\/session/);
    expect(text).toMatch(/CLAUDE\.md \(.*\) nested\s+1\/1 sessions/);
  });

  test("no logged loads falls back to disk estimate", async () => {
    setCachedResult(makeResult());
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("get_context_limit_stats", {});
    expect(text).toContain("no logged loads; disk estimate");
  });
});

describe("search_prompt_history", () => {
  const prev = process.env.CLAUDE_HISTORY_FILE;
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hist-mcp-"));
    const f = join(dir, "history.jsonl");
    writeFileSync(f, JSON.stringify({ display: "please refactor the widget", pastedContents: {}, timestamp: Date.now(), project: "/Users/x/proj", sessionId: "sess-abc" }) + "\n");
    process.env.CLAUDE_HISTORY_FILE = f;
    setCachedResult(makeResult());
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (prev === undefined) delete process.env.CLAUDE_HISTORY_FILE; else process.env.CLAUDE_HISTORY_FILE = prev;
  });

  test("finds a prompt and shows its session", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    const text = await server.text("search_prompt_history", { query: "WIDGET", days: 0, limit: 20, regex: false });
    expect(text).toContain("1 match");
    expect(text).toContain("session sess-abc");
    expect(text).toContain("refactor the widget");
  });

  test("no match and invalid regex", async () => {
    const server = new MockServer();
    registerTools(server as unknown as McpServer);
    expect(await server.text("search_prompt_history", { query: "zzzz", days: 0, limit: 20, regex: false })).toContain("No matching");
    expect(await server.text("search_prompt_history", { query: "(", days: 0, limit: 20, regex: true })).toContain("Invalid regex");
  });
});
