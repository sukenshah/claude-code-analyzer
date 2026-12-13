import { sumUsage, sumCost } from "./cost.js";
import { getProjectName, getProjectPath } from "./scanner.js";
import { scanClaudeMd } from "./claude-md.js";
import { emptyMeta, emptyLatency, emptyLatencyPart, emptySkills, MAX_INSTRUCTION_LOADS, MAX_CONTEXT_INJECTIONS, mergeArtifactLists, MAX_PERMISSION_TIMELINE } from "./parser.js";
import { mergeBackgroundTasks, mergeScheduledFires, mergeCronTasks } from "./background.js";
import { mergeFileChurn, mergeHumanEdits } from "./churn.js";
import { mergeApiRequests } from "./api-requests.js";
import { addReportedCost } from "./reconcile.js";
import type { LatencyMeta, LatencyPart, TurnRecord, SessionRecord, ProjectRecord, GlobalSummary, DailyStats, SessionMeta, SkillMeta, InstructionLoad, PermissionModeChange } from "./types.js";

function mergeLatencyPart(a: LatencyPart = emptyLatencyPart(), b: LatencyPart = emptyLatencyPart()): LatencyPart {
  const byTool: LatencyPart["toolExecByTool"] = {};
  for (const src of [a.toolExecByTool ?? {}, b.toolExecByTool ?? {}]) {
    for (const [k, v] of Object.entries(src)) {
      const t = byTool[k] ?? (byTool[k] = { count: 0, totalMs: 0, maxMs: 0 });
      t.count += v.count; t.totalMs += v.totalMs; t.maxMs = Math.max(t.maxMs, v.maxMs);
    }
  }
  return {
    thinkingMs: a.thinkingMs + b.thinkingMs, thinkingBlocks: a.thinkingBlocks + b.thinkingBlocks,
    toolInputStreamMs: a.toolInputStreamMs + b.toolInputStreamMs, toolInputStreams: a.toolInputStreams + b.toolInputStreams,
    toolExecMs: a.toolExecMs + b.toolExecMs,
    // Wall unions are per file; files of one session are summed (main-thread files don't overlap in practice).
    toolExecWallMs: (a.toolExecWallMs ?? 0) + (b.toolExecWallMs ?? 0),
    toolExecCount: a.toolExecCount + b.toolExecCount,
    toolExecIgnored: a.toolExecIgnored + b.toolExecIgnored, toolExecByTool: byTool,
  };
}

export function mergeLatency(a: LatencyMeta = emptyLatency(), b: LatencyMeta = emptyLatency()): LatencyMeta {
  return { main: mergeLatencyPart(a.main, b.main), subagent: mergeLatencyPart(a.subagent, b.subagent) };
}

export function mergeToolCallCounts(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = (out[k] ?? 0) + v;
  }
  return out;
}

function mergeSkills(a?: SkillMeta, b?: SkillMeta): SkillMeta {
  const x = a ?? emptySkills(), y = b ?? emptySkills();
  return {
    invocations: [...x.invocations, ...y.invocations].sort((p, q) => p.ts.localeCompare(q.ts)),
    listing: {
      events: x.listing.events + y.listing.events,
      initialEvents: x.listing.initialEvents + y.listing.initialEvents,
      chars: x.listing.chars + y.listing.chars,
      maxChars: Math.max(x.listing.maxChars, y.listing.maxChars),
      maxSkillCount: Math.max(x.listing.maxSkillCount, y.listing.maxSkillCount),
      names: [...new Set([...x.listing.names, ...y.listing.names])],
    },
  };
}

function mergeInstructionLoads(a: InstructionLoad[] = [], b: InstructionLoad[] = []): InstructionLoad[] {
  const out: InstructionLoad[] = [];
  for (const l of [...a, ...b].sort((x, y) => x.ts.localeCompare(y.ts))) {
    const hit = out.find((o) => o.path === l.path && o.trigger === l.trigger && o.isSubagent === l.isSubagent);
    if (hit) {
      hit.count += l.count;
      if (l.chars > hit.chars) { hit.chars = l.chars; hit.tokens = l.tokens; }
    } else if (out.length < MAX_INSTRUCTION_LOADS) out.push({ ...l });
  }
  return out;
}

function mergePermissionTimeline(a: PermissionModeChange[] = [], b: PermissionModeChange[] = []): PermissionModeChange[] {
  const out: PermissionModeChange[] = [];
  for (const c of [...a, ...b].sort((x, y) => x.ts.localeCompare(y.ts))) {
    if (out.length && out[out.length - 1]!.mode === c.mode) continue;
    if (out.length >= MAX_PERMISSION_TIMELINE) break;
    out.push({ ...c });
  }
  return out;
}

export function mergeMeta(a: SessionMeta, b: SessionMeta): SessionMeta {
  return {
    aiTitle: a.aiTitle ?? b.aiTitle,
    entrypoint: a.entrypoint ?? b.entrypoint,
    gitBranch: a.gitBranch ?? b.gitBranch,
    permissionMode: a.permissionMode ?? b.permissionMode,
    permissionTimeline: mergePermissionTimeline(a.permissionTimeline, b.permissionTimeline),
    commandPermissionEvents: (a.commandPermissionEvents ?? 0) + (b.commandPermissionEvents ?? 0),
    version: a.version ?? b.version,
    mcpTools: [...new Set([...a.mcpTools, ...b.mcpTools])],
    mcpToolCalls: mergeToolCallCounts(a.mcpToolCalls ?? {}, b.mcpToolCalls ?? {}),
    compactEvents: [...a.compactEvents, ...b.compactEvents]
      .sort((x, y) => x.timestamp.localeCompare(y.timestamp)),
    limitHitCount: (a.limitHitCount ?? 0) + (b.limitHitCount ?? 0),
    hookInvocations: (a.hookInvocations ?? 0) + (b.hookInvocations ?? 0),
    hookErrors: (a.hookErrors ?? 0) + (b.hookErrors ?? 0),
    hookDurationMs: (a.hookDurationMs ?? 0) + (b.hookDurationMs ?? 0),
    queuedMessages: (a.queuedMessages ?? 0) + (b.queuedMessages ?? 0),
    queuedSystemMessages: (a.queuedSystemMessages ?? 0) + (b.queuedSystemMessages ?? 0),
    queueAbsorbedMidTurn: (a.queueAbsorbedMidTurn ?? 0) + (b.queueAbsorbedMidTurn ?? 0),
    permissionDecisions: mergeToolCallCounts(a.permissionDecisions ?? {}, b.permissionDecisions ?? {}),
    bashTimeouts: (a.bashTimeouts ?? 0) + (b.bashTimeouts ?? 0),
    bashLargeOutputs: (a.bashLargeOutputs ?? 0) + (b.bashLargeOutputs ?? 0),
    apiErrorCount: (a.apiErrorCount ?? 0) + (b.apiErrorCount ?? 0),
    turnDurationsMs: [...(a.turnDurationsMs ?? []), ...(b.turnDurationsMs ?? [])],
    toolCalls: mergeToolCallCounts(a.toolCalls ?? {}, b.toolCalls ?? {}),
    toolErrors: mergeToolCallCounts(a.toolErrors ?? {}, b.toolErrors ?? {}),
    permissionDenials: mergeToolCallCounts(a.permissionDenials ?? {}, b.permissionDenials ?? {}),
    reportedCost: addReportedCost(a.reportedCost ?? null, b.reportedCost ?? null),
    latency: mergeLatency(a.latency, b.latency),
    timeline: [...(a.timeline ?? []), ...(b.timeline ?? [])].sort((x, y) => x.ts.localeCompare(y.ts)),
    skills: mergeSkills(a.skills, b.skills),
    instructionLoads: mergeInstructionLoads(a.instructionLoads, b.instructionLoads),
    artifacts: mergeArtifactLists(a.artifacts, b.artifacts),
    backgroundTasks: mergeBackgroundTasks(a.backgroundTasks, b.backgroundTasks),
    scheduledFires: mergeScheduledFires(a.scheduledFires, b.scheduledFires),
    scheduledFireCount: (a.scheduledFireCount ?? a.scheduledFires?.length ?? 0) + (b.scheduledFireCount ?? b.scheduledFires?.length ?? 0),
    cronTasks: mergeCronTasks(a.cronTasks, b.cronTasks),
    fileChurn: mergeFileChurn(a.fileChurn, b.fileChurn),
    apiRequests: mergeApiRequests(a.apiRequests, b.apiRequests),
    humanEdits: mergeHumanEdits(a.humanEdits, b.humanEdits),
    contextInjections: [...(a.contextInjections ?? []), ...(b.contextInjections ?? [])].sort((x, y) => x.ts.localeCompare(y.ts)).slice(0, MAX_CONTEXT_INJECTIONS),
    contextInjectionsDropped: (a.contextInjectionsDropped ?? 0) + (b.contextInjectionsDropped ?? 0) + Math.max(0, (a.contextInjections?.length ?? 0) + (b.contextInjections?.length ?? 0) - MAX_CONTEXT_INJECTIONS),
    thinkingDrops: [...(a.thinkingDrops ?? []), ...(b.thinkingDrops ?? [])].sort((x, y) => x.timestamp.localeCompare(y.timestamp)),
  };
}

export function aggregateToSessions(turns: TurnRecord[], metaBySession?: Map<string, SessionMeta>): Map<string, SessionRecord> {
  const bySession = new Map<string, TurnRecord[]>();

  for (const turn of turns) {
    const existing = bySession.get(turn.sessionId) ?? [];
    existing.push(turn);
    bySession.set(turn.sessionId, existing);
  }

  const sessions = new Map<string, SessionRecord>();

  for (const [sessionId, sessionTurns] of bySession) {
    const sorted = [...sessionTurns].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const subagents = sorted.filter((t) => t.isSubagent);
    const allTurns = sorted;

    const projectKey = sorted[0]?.projectKey ?? "";
    const totals = sumUsage(allTurns.map((t) => t.usage));
    const totalCost = sumCost(allTurns.map((t) => t.cost));
    const subagentIds = new Set(subagents.map((t) => t.agentId).filter(Boolean));

    sessions.set(sessionId, {
      sessionId,
      projectKey,
      projectName: getProjectName(projectKey),
      firstTimestamp: sorted[0]?.timestamp ?? "",
      lastTimestamp: sorted[sorted.length - 1]?.timestamp ?? "",
      turns: allTurns,
      totals,
      totalCost,
      hasSubagents: subagents.length > 0,
      subagentCount: subagentIds.size,
      meta: metaBySession?.get(sessionId) ?? emptyMeta(),
    });
  }

  return sessions;
}

export function aggregateToProjects(sessions: Map<string, SessionRecord>, projectPaths?: Map<string, string>): Map<string, ProjectRecord> {
  const byProject = new Map<string, SessionRecord[]>();

  for (const session of sessions.values()) {
    const existing = byProject.get(session.projectKey) ?? [];
    existing.push(session);
    byProject.set(session.projectKey, existing);
  }

  const projects = new Map<string, ProjectRecord>();

  for (const [projectKey, projectSessions] of byProject) {
    const sorted = [...projectSessions].sort((a, b) =>
      b.lastTimestamp.localeCompare(a.lastTimestamp)
    );
    const totals = sumUsage(sorted.map((s) => s.totals));
    const totalCost = sorted.reduce((acc, s) => acc + s.totalCost, 0);
    const projectPath = projectPaths?.get(projectKey) ?? getProjectPath(projectKey);

    projects.set(projectKey, {
      projectKey,
      projectName: getProjectName(projectKey),
      projectPath,
      sessionCount: sorted.length,
      sessions: sorted,
      totals,
      totalCost,
      claudeMd: scanClaudeMd(projectPath),
      limitHitCount: sorted.reduce((acc, s) => acc + (s.meta.limitHitCount ?? 0), 0),
    });
  }

  return projects;
}

export function buildGlobalSummary(
  projects: Map<string, ProjectRecord>,
  allTurns: TurnRecord[]
): GlobalSummary {
  const totals = sumUsage(allTurns.map((t) => t.usage));
  let totalCost = 0;
  for (const p of projects.values()) totalCost += p.totalCost;

  const byModel: Record<string, { usage: typeof totals; cost: number }> = {};
  for (const turn of allTurns) {
    if (!byModel[turn.model]) {
      byModel[turn.model] = { usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, cost: 0 };
    }
    const entry = byModel[turn.model]!;
    entry.usage.input_tokens += turn.usage.input_tokens;
    entry.usage.output_tokens += turn.usage.output_tokens;
    entry.usage.cache_creation_input_tokens += turn.usage.cache_creation_input_tokens;
    entry.usage.cache_read_input_tokens += turn.usage.cache_read_input_tokens;
    entry.cost += turn.cost.totalCost;
  }

  // Daily stats
  const dailyMap = new Map<string, DailyStats>();
  for (const turn of allTurns) {
    const date = turn.timestamp.slice(0, 10); // UTC day; stats-cache days are local-time (see buildLongTermHistory)
    if (!dailyMap.has(date)) {
      dailyMap.set(date, { date, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cost: 0 });
    }
    const day = dailyMap.get(date)!;
    day.input_tokens += turn.usage.input_tokens;
    day.output_tokens += turn.usage.output_tokens;
    day.cache_creation_input_tokens += turn.usage.cache_creation_input_tokens;
    day.cache_read_input_tokens += turn.usage.cache_read_input_tokens;
    day.cost += turn.cost.totalCost;
  }

  const dailyStats = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));

  let sessionCount = 0;
  for (const p of projects.values()) sessionCount += p.sessionCount;

  let limitHitCount = 0;
  for (const p of projects.values()) limitHitCount += p.limitHitCount;

  return {
    projectCount: projects.size,
    sessionCount,
    turnCount: allTurns.length,
    totals,
    totalCost,
    byModel,
    dailyStats,
    limitHitCount,
  };
}
