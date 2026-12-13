import { estimateCacheMissCost, getModelPricing } from "./cost.js";
import type { TurnRecord, SessionRecord, LatencyPart } from "./types.js";

// Inter-turn gaps longer than this are treated as session breaks (user stepped away),
// not response latency, and excluded from cadence stats.
const CADENCE_CAP_SEC = 30 * 60;

export interface CadenceStats {
  medianGapSec: number;
  p90GapSec: number;
  sampleCount: number;
}

export interface TemporalBucket {
  label: string;
  turns: number;
  cost: number;
}

// One cell of the hour × weekday grid (UTC, same convention as byHour/byWeekday).
// prompts = distinct promptIds whose earliest turn falls in this cell.
export interface HourWeekdayCell {
  turns: number;
  cost: number;
  prompts: number;
}

export interface CacheMissReasonRow {
  reason: string;
  tokens: number;
  estCost: number;
}

export interface ToolReliabilityRow {
  tool: string;
  calls: number;
  errors: number;
  // Percentage (0-100), errors / calls.
  errorRate: number;
}

export interface PermissionDenialRow {
  kind: string;
  count: number;
}

export interface ContextBucketRow {
  label: string;
  minTokens: number;
  maxTokens: number | null;
  turns: number;
  cost: number;
  avgCostPerTurn: number;
}

export interface ContextTopSessionRow {
  sessionId: string;
  projectName: string;
  peakTokens: number;
  turns: number;
  cost: number;
}

export interface OriginRow {
  origin: string;
  prompts: number;
  turns: number;
  cost: number;
  costShare: number;
}

export interface EffortRow {
  effort: string;
  turns: number;
  cost: number;
  outputTokens: number;
  costShare: number;
}

export interface ThinkingDropSummary {
  events: number;
  sessionsAffected: number;
  blocksDropped: number;
  cacheWriteTokens: number;
  estWasteCost: number;
  byChangeKind: Array<{ kind: string; events: number; cacheWriteTokens: number; estWasteCost: number }>;
  byModel: Array<{ model: string; events: number; estWasteCost: number }>;
  topSessions: Array<{ sessionId: string; projectName: string; events: number; estWasteCost: number }>;
}

export interface LatencyThread {
  thinkingMs: number;
  toolInputStreamMs: number;
  // Summed per call (parallel calls overlap).
  toolExecMs: number;
  // Wall-clock union of tool-call intervals (parallel calls counted once).
  toolExecWallMs: number;
  toolExecCount: number;
  toolExecIgnored: number;
}

export interface LatencySummary {
  // Sessions with system/turn_duration records; only these feed main-thread totals and shares.
  coveredSessions: number;
  // Sessions with main-thread latency data but no turn_duration records (excluded from shares).
  uncoveredSessions: number;
  // Sum of main-thread per-prompt wall time (turn_duration) over covered sessions.
  turnWallMs: number;
  // Main thread, covered sessions only.
  main: LatencyThread;
  // Subagent files across all sessions. Runs in parallel with the main thread, so not part of shares.
  subagent: LatencyThread;
  reported: { sessions: number; apiMs: number; toolMs: number; wallMs: number };
  // Main-thread components as % of turnWallMs (toolExec uses the wall-clock union). 0 without wall time.
  shares: { thinking: number; toolInputStream: number; toolExec: number };
  // Summed per-call execution time across main + subagents (overlapping, not wall time).
  byTool: Array<{ tool: string; count: number; totalMs: number; avgMs: number; maxMs: number }>;
  topSessions: Array<{ sessionId: string; projectName: string; thinkingMs: number; toolExecWallMs: number; subagentToolExecMs: number; turnWallMs: number }>;
}

export interface PermissionModeRow {
  mode: string;
  turns: number;
  cost: number;
  costShare: number;
  // Sessions that spent at least one turn in this mode.
  sessions: number;
  // Wall-clock active time: gaps between consecutive turns (<= 30 min) credited to the later turn's mode.
  activeMs: number;
}

export interface PermissionModeStats {
  rows: PermissionModeRow[];
  // Sessions whose timeline has more than one distinct mode, and total mode changes (entries beyond the first).
  sessionsWithChanges: number;
  totalChanges: number;
  commandPermissionEvents: number;
}

/** Spend by permission mode: each turn goes to the mode active at its timestamp (session's first mode before any record). */
export function buildPermissionModeStats(sessions: Iterable<SessionRecord>): PermissionModeStats {
  const byMode = new Map<string, PermissionModeRow & { sessionSet: Set<string> }>();
  let sessionsWithChanges = 0, totalChanges = 0, commandPermissionEvents = 0;
  for (const s of sessions) {
    const tl = [...(s.meta.permissionTimeline ?? [])].sort((a, b) => a.ts.localeCompare(b.ts));
    commandPermissionEvents += s.meta.commandPermissionEvents ?? 0;
    if (tl.length > 1) { sessionsWithChanges++; totalChanges += tl.length - 1; }
    const fallback = tl[0]?.mode ?? s.meta.permissionMode ?? "unknown";
    const turns = [...s.turns].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    let idx = -1, prevMs: number | null = null;
    for (const t of turns) {
      while (idx + 1 < tl.length && tl[idx + 1]!.ts <= t.timestamp) idx++;
      const mode = idx >= 0 ? tl[idx]!.mode : fallback;
      const row = byMode.get(mode) ?? { mode, turns: 0, cost: 0, costShare: 0, sessions: 0, activeMs: 0, sessionSet: new Set<string>() };
      byMode.set(mode, row);
      row.turns++; row.cost += t.cost.totalCost; row.sessionSet.add(s.sessionId);
      const ms = Date.parse(t.timestamp);
      if (!Number.isNaN(ms)) {
        if (prevMs !== null && ms - prevMs > 0 && ms - prevMs <= CADENCE_CAP_SEC * 1000) row.activeMs += ms - prevMs;
        prevMs = ms;
      }
    }
  }
  const total = [...byMode.values()].reduce((a, r) => a + r.cost, 0);
  const rows = [...byMode.values()].map(({ sessionSet, ...r }) => ({ ...r, sessions: sessionSet.size, costShare: total > 0 ? r.cost / total : 0 }))
    .sort((a, b) => b.cost - a.cost);
  return { rows, sessionsWithChanges, totalChanges, commandPermissionEvents };
}

export interface CompactionQualityRow {
  sessionId: string;
  projectName: string;
  timestamp: string;
  trigger: string;
  idle: boolean;
  tokensLost: number;
  reattachedFiles: number;
  reattachedTokens: number;
  reattachedRefs: number;
  // Main-thread turns after the compaction (up to POST_COMPACT_TURNS) and what they cost.
  postTurns: number;
  postCost: number;
  // First post-compaction turn: cache-write tokens / cost = the context rebuild.
  rebuildWriteTokens: number;
  rebuildCost: number;
}

export interface CompactionQualityGroup {
  count: number;
  avgTokensLost: number;
  avgReattachedFiles: number;
  avgReattachedTokens: number;
  avgRefs: number;
  avgPostCost: number;
  avgRebuildCost: number;
}

export interface CompactionQuality {
  total: number;
  // Subagent compactions with no agentId: cannot be costed against the right thread, so left out of rows and averages.
  excludedSubagent: number;
  idle: CompactionQualityGroup;
  midWork: CompactionQualityGroup;
  all: CompactionQualityGroup;
  // Costliest post-compaction windows, most expensive first.
  top: CompactionQualityRow[];
}

export const POST_COMPACT_TURNS = 3;

function compactionGroup(rows: CompactionQualityRow[]): CompactionQualityGroup {
  const n = rows.length || 1;
  const avg = (f: (r: CompactionQualityRow) => number) => rows.length ? rows.reduce((a, r) => a + f(r), 0) / n : 0;
  return {
    count: rows.length,
    avgTokensLost: Math.round(avg((r) => r.tokensLost)),
    avgReattachedFiles: avg((r) => r.reattachedFiles),
    avgReattachedTokens: Math.round(avg((r) => r.reattachedTokens)),
    avgRefs: avg((r) => r.reattachedRefs),
    avgPostCost: avg((r) => r.postCost),
    avgRebuildCost: avg((r) => r.rebuildCost),
  };
}

/** Per-compaction quality: idle vs mid-work, files re-attached, and the cost of the next few turns / cache rebuild. */
export function buildCompactionQuality(sessions: Iterable<SessionRecord>, topN = 10): CompactionQuality {
  const rows: CompactionQualityRow[] = [];
  let excludedSubagent = 0;
  for (const s of sessions) {
    if (s.meta.compactEvents.length === 0) continue;
    const sorted = [...s.turns].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const main = sorted.filter((t) => !t.isSubagent);
    for (const ev of s.meta.compactEvents) {
      // Cost the turns of the thread that compacted: main, or that subagent's own turns.
      let thread = main;
      if (ev.isSubagent) {
        if (!ev.agentId) { excludedSubagent++; continue; }
        thread = sorted.filter((t) => t.isSubagent && t.agentId === ev.agentId);
      }
      const post = thread.filter((t) => t.timestamp > ev.timestamp).slice(0, POST_COMPACT_TURNS);
      const first = post[0];
      rows.push({
        sessionId: s.sessionId, projectName: s.projectName, timestamp: ev.timestamp, trigger: ev.trigger,
        idle: ev.idle === true, tokensLost: Math.max(0, ev.preTokens - ev.postTokens),
        reattachedFiles: ev.reattachedFiles ?? 0, reattachedTokens: ev.reattachedTokens ?? 0, reattachedRefs: ev.reattachedRefs ?? 0,
        postTurns: post.length, postCost: post.reduce((a, t) => a + t.cost.totalCost, 0),
        rebuildWriteTokens: first?.usage.cache_creation_input_tokens ?? 0, rebuildCost: first?.cost.cacheWriteCost ?? 0,
      });
    }
  }
  return {
    total: rows.length,
    excludedSubagent,
    idle: compactionGroup(rows.filter((r) => r.idle)),
    midWork: compactionGroup(rows.filter((r) => !r.idle)),
    all: compactionGroup(rows),
    top: [...rows].sort((a, b) => b.postCost - a.postCost).slice(0, topN),
  };
}

export interface EfficiencyInsights {
  // Spend and active time per permission mode (turn attributed to the mode active at its timestamp).
  permissionModes?: PermissionModeStats;
  context: {
    medianTokens: number;
    p90Tokens: number;
    maxTokens: number;
    cacheReadCost: number;
    cacheReadCostShare: number;
    buckets: ContextBucketRow[];
    topSessions: ContextTopSessionRow[];
  };
  prompts: {
    count: number;
    totalCost: number;
    medianCost: number;
    p90Cost: number;
    maxCost: number;
    medianApiTurns: number;
    p90ApiTurns: number;
    medianToolCalls: number;
    p90ToolCalls: number;
    unattributedTurns: number;
    unattributedCost: number;
  };
  byOrigin: OriginRow[];
  byEffort: EffortRow[];
  permissions: { total: number; autoApproved: number; manualApproved: number; rejected: number; manualRate: number };
  bashHealth: { calls: number; timeouts: number; largeOutputs: number; timeoutRate: number };
  // Cadence: wall-clock gap between consecutive main (non-subagent) turns in a session.
  cadence: CadenceStats;
  // Temporal: how usage spreads across hour-of-day and weekday (UTC).
  byHour: TemporalBucket[];
  byWeekday: TemporalBucket[];
  // hourWeekday[weekday 0=Sun..6=Sat][hour 0..23], UTC.
  hourWeekday: HourWeekdayCell[][];
  // Model switching within a single session.
  modelSwitching: {
    totalSessions: number;
    sessionsWithMultipleModels: number;
    multiModelPct: number;
    switchEvents: number;
  };
  // How much spend/tokens go to subagents vs the main thread.
  subagentShare: {
    mainCost: number;
    subagentCost: number;
    subagentCostPct: number;
    mainTokens: number;
    subagentTokens: number;
  };
  // Tokens lost to prompt-cache invalidation and the estimated dollars wasted.
  cacheMiss: {
    totalMissTokens: number;
    estWastedCost: number;
    turnsAffected: number;
    byReason: CacheMissReasonRow[];
  };
  // Thinking-block drops caused by request-prefix changes, and the cache rebuilds they forced.
  thinkingDrops: ThinkingDropSummary;
  // Where time goes: thinking, tool-input streaming, derived tool execution vs wall time.
  latency: LatencySummary;
  // Ephemeral cache-creation split by TTL bucket.
  ephemeral: {
    total5mTokens: number;
    total1hTokens: number;
    pct5m: number;
  };
  // Hook overhead aggregated across sessions.
  hooks: {
    totalInvocations: number;
    totalErrors: number;
    errorRate: number;
    totalDurationMs: number;
    avgDurationMs: number;
  };
  // Queued-message (impatience) signal.
  queue: {
    totalQueued: number;
    sessionsWithQueue: number;
    systemMessages: number;
    absorbedMidTurn: number;
  };
  // Wall-clock duration of turns (system/turn_duration records).
  turnDuration: { count: number; medianMs: number; p90Ms: number; totalMs: number };
  // Thinking tokens: share = thinking / output (0-1); estimatedCost at each turn's output rate.
  thinking: { thinkingTokens: number; outputTokens: number; share: number; estimatedCost: number };
  // All tools sorted by calls desc; errorRate is a percentage (0-100).
  toolReliability: ToolReliabilityRow[];
  toolErrorRate: number;
  permissionDenials: PermissionDenialRow[];
  apiErrors: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function buildEfficiencyInsights(
  turns: TurnRecord[],
  sessionsIter: Iterable<SessionRecord>,
): EfficiencyInsights {
  const sessions = [...sessionsIter];
  // ── Cadence: gap between consecutive main turns within each session ──────────
  const gaps: number[] = [];
  const bySession = new Map<string, TurnRecord[]>();
  for (const t of turns) {
    if (t.isSubagent) continue;
    const arr = bySession.get(t.sessionId) ?? [];
    arr.push(t);
    bySession.set(t.sessionId, arr);
  }
  for (const arr of bySession.values()) {
    arr.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    for (let i = 1; i < arr.length; i++) {
      const gap = (Date.parse(arr[i]!.timestamp) - Date.parse(arr[i - 1]!.timestamp)) / 1000;
      if (gap > 0 && gap <= CADENCE_CAP_SEC) gaps.push(gap);
    }
  }
  gaps.sort((a, b) => a - b);
  const cadence: CadenceStats = {
    medianGapSec: percentile(gaps, 50),
    p90GapSec: percentile(gaps, 90),
    sampleCount: gaps.length,
  };

  // ── Temporal: hour-of-day and weekday distributions ─────────────────────────
  const hourTurns = new Array(24).fill(0);
  const hourCost = new Array(24).fill(0);
  const wdTurns = new Array(7).fill(0);
  const wdCost = new Array(7).fill(0);
  for (const t of turns) {
    const hour = Number(t.timestamp.slice(11, 13));
    if (hour >= 0 && hour < 24) {
      hourTurns[hour]++;
      hourCost[hour] += t.cost.totalCost;
    }
    const ms = Date.parse(t.timestamp);
    if (!Number.isNaN(ms)) {
      const wd = new Date(ms).getUTCDay();
      wdTurns[wd]++;
      wdCost[wd] += t.cost.totalCost;
    }
  }
  const hourWeekday: HourWeekdayCell[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ turns: 0, cost: 0, prompts: 0 })),
  );
  const promptFirst = new Map<string, string>();
  for (const t of turns) {
    const ms = Date.parse(t.timestamp);
    if (Number.isNaN(ms)) continue;
    const d = new Date(ms);
    const cell = hourWeekday[d.getUTCDay()]![d.getUTCHours()]!;
    cell.turns++;
    cell.cost += t.cost.totalCost;
    if (t.promptId) {
      const prev = promptFirst.get(t.promptId);
      if (!prev || t.timestamp < prev) promptFirst.set(t.promptId, t.timestamp);
    }
  }
  for (const ts of promptFirst.values()) {
    const d = new Date(Date.parse(ts));
    hourWeekday[d.getUTCDay()]![d.getUTCHours()]!.prompts++;
  }
  const byHour: TemporalBucket[] = hourTurns.map((turns, h) => ({
    label: `${String(h).padStart(2, "0")}:00`,
    turns,
    cost: hourCost[h],
  }));
  const byWeekday: TemporalBucket[] = wdTurns.map((turns, d) => ({
    label: WEEKDAYS[d]!,
    turns,
    cost: wdCost[d],
  }));

  // ── Model switching + subagent share ────────────────────────────────────────
  let totalSessions = 0;
  let sessionsWithMultipleModels = 0;
  let switchEvents = 0;
  let mainCost = 0, subagentCost = 0, mainTokens = 0, subagentTokens = 0;

  const tokensOf = (t: TurnRecord) =>
    t.usage.input_tokens + t.usage.output_tokens +
    t.usage.cache_creation_input_tokens + t.usage.cache_read_input_tokens;

  for (const s of sessions) {
    totalSessions++;
    const mainTurns = s.turns.filter((t) => !t.isSubagent && t.model !== "<synthetic>");
    mainTurns.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const distinct = new Set(mainTurns.map((t) => t.model));
    if (distinct.size > 1) sessionsWithMultipleModels++;
    for (let i = 1; i < mainTurns.length; i++) {
      if (mainTurns[i]!.model !== mainTurns[i - 1]!.model) switchEvents++;
    }
    for (const t of s.turns) {
      if (t.isSubagent) { subagentCost += t.cost.totalCost; subagentTokens += tokensOf(t); }
      else { mainCost += t.cost.totalCost; mainTokens += tokensOf(t); }
    }
  }

  // ── Cache-miss waste ─────────────────────────────────────────────────────────
  let totalMissTokens = 0, estWastedCost = 0, turnsAffected = 0;
  const reasonTokens = new Map<string, number>();
  const reasonCost = new Map<string, number>();
  for (const t of turns) {
    if (t.cacheMissTokens <= 0) continue;
    turnsAffected++;
    totalMissTokens += t.cacheMissTokens;
    const cost = estimateCacheMissCost(t.cacheMissTokens, t.model);
    estWastedCost += cost;
    const reason = t.cacheMissReason ?? "unknown";
    reasonTokens.set(reason, (reasonTokens.get(reason) ?? 0) + t.cacheMissTokens);
    reasonCost.set(reason, (reasonCost.get(reason) ?? 0) + cost);
  }
  const byReason: CacheMissReasonRow[] = [...reasonTokens.entries()]
    .map(([reason, tokens]) => ({ reason, tokens, estCost: reasonCost.get(reason) ?? 0 }))
    .sort((a, b) => b.tokens - a.tokens);

  // ── Thinking drops ───────────────────────────────────────────────────────────
  const thinkingDrops: ThinkingDropSummary = {
    events: 0, sessionsAffected: 0, blocksDropped: 0, cacheWriteTokens: 0, estWasteCost: 0,
    byChangeKind: [], byModel: [], topSessions: [],
  };
  {
    const kindAgg = new Map<string, { events: number; cacheWriteTokens: number; estWasteCost: number }>();
    const modelAgg = new Map<string, { events: number; estWasteCost: number }>();
    const sessAgg = new Map<string, { projectName: string; events: number; estWasteCost: number }>();
    for (const s of sessions) {
      for (const d of s.meta.thinkingDrops ?? []) {
        thinkingDrops.events++;
        thinkingDrops.blocksDropped += d.blocksDropped;
        thinkingDrops.cacheWriteTokens += d.cacheWriteTokens;
        thinkingDrops.estWasteCost += d.estWasteCost;
        for (const kind of d.changeKinds.length ? d.changeKinds : ["none"]) {
          const k = kindAgg.get(kind) ?? { events: 0, cacheWriteTokens: 0, estWasteCost: 0 };
          k.events++; k.cacheWriteTokens += d.cacheWriteTokens; k.estWasteCost += d.estWasteCost;
          kindAgg.set(kind, k);
        }
        const m = modelAgg.get(d.model) ?? { events: 0, estWasteCost: 0 };
        m.events++; m.estWasteCost += d.estWasteCost;
        modelAgg.set(d.model, m);
        const sa = sessAgg.get(s.sessionId) ?? { projectName: s.projectName, events: 0, estWasteCost: 0 };
        sa.events++; sa.estWasteCost += d.estWasteCost;
        sessAgg.set(s.sessionId, sa);
      }
    }
    thinkingDrops.sessionsAffected = sessAgg.size;
    thinkingDrops.byChangeKind = [...kindAgg.entries()].map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.estWasteCost - a.estWasteCost);
    thinkingDrops.byModel = [...modelAgg.entries()].map(([model, v]) => ({ model, ...v })).sort((a, b) => b.estWasteCost - a.estWasteCost);
    thinkingDrops.topSessions = [...sessAgg.entries()].map(([sessionId, v]) => ({ sessionId, ...v }))
      .sort((a, b) => b.estWasteCost - a.estWasteCost).slice(0, 10);
  }

  // ── Latency breakdown ────────────────────────────────────────────────────────
  const emptyThread = (): LatencyThread => ({ thinkingMs: 0, toolInputStreamMs: 0, toolExecMs: 0, toolExecWallMs: 0, toolExecCount: 0, toolExecIgnored: 0 });
  const addThread = (t: LatencyThread, p: LatencyPart) => {
    t.thinkingMs += p.thinkingMs; t.toolInputStreamMs += p.toolInputStreamMs;
    t.toolExecMs += p.toolExecMs; t.toolExecWallMs += p.toolExecWallMs ?? 0;
    t.toolExecCount += p.toolExecCount; t.toolExecIgnored += p.toolExecIgnored;
  };
  const latency: LatencySummary = {
    coveredSessions: 0, uncoveredSessions: 0, turnWallMs: 0, main: emptyThread(), subagent: emptyThread(),
    reported: { sessions: 0, apiMs: 0, toolMs: 0, wallMs: 0 },
    shares: { thinking: 0, toolInputStream: 0, toolExec: 0 }, byTool: [], topSessions: [],
  };
  {
    const toolAgg = new Map<string, { count: number; totalMs: number; maxMs: number }>();
    const rows: LatencySummary["topSessions"] = [];
    for (const s of sessions) {
      const rc = s.meta.reportedCost;
      if (rc) {
        latency.reported.sessions++;
        latency.reported.apiMs += rc.apiDurationMs; latency.reported.toolMs += rc.toolDurationMs; latency.reported.wallMs += rc.wallDurationMs;
      }
      const l = s.meta.latency;
      if (!l?.main || !l?.subagent) continue;
      addThread(latency.subagent, l.subagent);
      for (const part of [l.main, l.subagent]) {
        for (const [tool, v] of Object.entries(part.toolExecByTool ?? {})) {
          const t = toolAgg.get(tool) ?? { count: 0, totalMs: 0, maxMs: 0 };
          t.count += v.count; t.totalMs += v.totalMs; t.maxMs = Math.max(t.maxMs, v.maxMs);
          toolAgg.set(tool, t);
        }
      }
      // Shares need a denominator: sessions without turn_duration records stay out of main totals.
      const wall = (s.meta.turnDurationsMs ?? []).reduce((x, y) => x + y, 0);
      if (wall <= 0) {
        if (l.main.thinkingMs > 0 || l.main.toolInputStreamMs > 0 || l.main.toolExecCount > 0) latency.uncoveredSessions++;
        continue;
      }
      latency.coveredSessions++;
      latency.turnWallMs += wall;
      addThread(latency.main, l.main);
      rows.push({ sessionId: s.sessionId, projectName: s.projectName, thinkingMs: l.main.thinkingMs, toolExecWallMs: l.main.toolExecWallMs ?? 0, subagentToolExecMs: l.subagent.toolExecWallMs ?? 0, turnWallMs: wall });
    }
    const pct = (ms: number) => latency.turnWallMs > 0 ? (ms / latency.turnWallMs) * 100 : 0;
    latency.shares = { thinking: pct(latency.main.thinkingMs), toolInputStream: pct(latency.main.toolInputStreamMs), toolExec: pct(latency.main.toolExecWallMs) };
    latency.byTool = [...toolAgg.entries()].map(([tool, v]) => ({ tool, count: v.count, totalMs: v.totalMs, avgMs: v.count ? v.totalMs / v.count : 0, maxMs: v.maxMs }))
      .sort((a, b) => b.totalMs - a.totalMs).slice(0, 15);
    latency.topSessions = rows.sort((a, b) => b.turnWallMs - a.turnWallMs).slice(0, 10);
  }

  // ── Ephemeral TTL split ──────────────────────────────────────────────────────
  let total5mTokens = 0, total1hTokens = 0;
  for (const t of turns) {
    total5mTokens += t.ephemeral5mTokens;
    total1hTokens += t.ephemeral1hTokens;
  }
  const ephTotal = total5mTokens + total1hTokens;

  // ── Hooks + queue (from session meta) ────────────────────────────────────────
  let hookInvocations = 0, hookErrors = 0, hookDurationMs = 0;
  let totalQueued = 0, sessionsWithQueue = 0, systemMessages = 0, absorbedMidTurn = 0;
  for (const s of sessions) {
    hookInvocations += s.meta.hookInvocations ?? 0;
    hookErrors += s.meta.hookErrors ?? 0;
    hookDurationMs += s.meta.hookDurationMs ?? 0;
    const q = s.meta.queuedMessages ?? 0;
    totalQueued += q;
    if (q > 0) sessionsWithQueue++;
    systemMessages += s.meta.queuedSystemMessages ?? 0;
    absorbedMidTurn += s.meta.queueAbsorbedMidTurn ?? 0;
  }

  // ── Turn durations, tools, denials, API errors, thinking ────────────────────
  const durations: number[] = [];
  const calls: Record<string, number> = {};
  const errs: Record<string, number> = {};
  const denials: Record<string, number> = {};
  let apiErrors = 0;
  for (const s of sessions) {
    durations.push(...(s.meta.turnDurationsMs ?? []));
    for (const [k, v] of Object.entries(s.meta.toolCalls ?? {})) calls[k] = (calls[k] ?? 0) + v;
    for (const [k, v] of Object.entries(s.meta.toolErrors ?? {})) errs[k] = (errs[k] ?? 0) + v;
    for (const [k, v] of Object.entries(s.meta.permissionDenials ?? {})) denials[k] = (denials[k] ?? 0) + v;
    apiErrors += s.meta.apiErrorCount ?? 0;
  }
  durations.sort((a, b) => a - b);
  const turnDuration = {
    count: durations.length,
    medianMs: percentile(durations, 50),
    p90Ms: percentile(durations, 90),
    totalMs: durations.reduce((a, b) => a + b, 0),
  };
  const toolNames = new Set([...Object.keys(calls), ...Object.keys(errs)]);
  const toolReliability: ToolReliabilityRow[] = [...toolNames]
    .map((tool) => {
      const c = calls[tool] ?? 0;
      const e = errs[tool] ?? 0;
      return { tool, calls: c, errors: e, errorRate: c > 0 ? (e / c) * 100 : 0 };
    })
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool));
  const totalCalls = Object.values(calls).reduce((a, b) => a + b, 0);
  const totalErrs = Object.values(errs).reduce((a, b) => a + b, 0);
  const permissionDenials: PermissionDenialRow[] = Object.entries(denials)
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);
  let thinkingTokens = 0, outputTokens = 0, thinkingCost = 0;
  for (const t of turns) {
    const th = t.thinkingTokens ?? 0;
    thinkingTokens += th;
    outputTokens += t.usage.output_tokens;
    thinkingCost += (th / 1_000_000) * getModelPricing(t.model).output;
  }

  // ── Context size ────────────────────────────────────────────────────────────
  const ctxOf = (t: TurnRecord) =>
    t.usage.input_tokens + t.usage.cache_read_input_tokens + t.usage.cache_creation_input_tokens;
  const totalCost = turns.reduce((a, t) => a + t.cost.totalCost, 0);
  const BUCKETS: Array<[string, number, number | null]> = [
    ["<50K", 0, 50_000], ["50–100K", 50_000, 100_000], ["100–200K", 100_000, 200_000],
    ["200–400K", 200_000, 400_000], ["400K+", 400_000, null],
  ];
  const buckets: ContextBucketRow[] = BUCKETS.map(([label, minTokens, maxTokens]) => ({
    label, minTokens, maxTokens, turns: 0, cost: 0, avgCostPerTurn: 0,
  }));
  const ctxSorted: number[] = [];
  let cacheReadCost = 0;
  const peakBySession = new Map<string, { peak: number; turns: number; cost: number }>();
  for (const t of turns) {
    const c = ctxOf(t);
    ctxSorted.push(c);
    cacheReadCost += t.cost.cacheReadCost;
    const b = buckets.find((x) => c >= x.minTokens && (x.maxTokens === null || c < x.maxTokens))!;
    b.turns++;
    b.cost += t.cost.totalCost;
    const e = peakBySession.get(t.sessionId) ?? { peak: 0, turns: 0, cost: 0 };
    e.peak = Math.max(e.peak, c); e.turns++; e.cost += t.cost.totalCost;
    peakBySession.set(t.sessionId, e);
  }
  for (const b of buckets) b.avgCostPerTurn = b.turns > 0 ? b.cost / b.turns : 0;
  ctxSorted.sort((a, b) => a - b);
  const nameBySession = new Map(sessions.map((s) => [s.sessionId, s.projectName]));
  const context = {
    medianTokens: percentile(ctxSorted, 50),
    p90Tokens: percentile(ctxSorted, 90),
    maxTokens: ctxSorted.length ? ctxSorted[ctxSorted.length - 1]! : 0,
    cacheReadCost,
    cacheReadCostShare: totalCost > 0 ? cacheReadCost / totalCost : 0,
    buckets,
    topSessions: [...peakBySession.entries()]
      .map(([sessionId, e]) => ({ sessionId, projectName: nameBySession.get(sessionId) ?? "", peakTokens: e.peak, turns: e.turns, cost: e.cost }))
      .sort((a, b) => b.peakTokens - a.peakTokens)
      .slice(0, 5),
  };

  // ── Prompts, origin, effort ─────────────────────────────────────────────────
  const promptAgg = new Map<string, { cost: number; turns: number; tools: number; origin: string | null }>();
  let unattributedTurns = 0, unattributedCost = 0;
  const originAgg = new Map<string, { prompts: Set<string>; turns: number; cost: number }>();
  const effortAgg = new Map<string, { turns: number; cost: number; out: number }>();
  // Subagent files share the parent's promptId, but the line carrying the origin exists only
  // in the main file. Resolve origin per (session, prompt) so subagent turns inherit it.
  const promptKey = (t: TurnRecord) => `${t.sessionId}\u0000${t.promptId}`;
  const originByPrompt = new Map<string, string>();
  for (const t of turns) {
    if (t.promptId && t.promptOrigin && !originByPrompt.has(promptKey(t))) originByPrompt.set(promptKey(t), t.promptOrigin);
  }
  for (const t of turns) {
    const origin = t.promptOrigin ?? (t.promptId ? originByPrompt.get(promptKey(t)) : undefined) ?? "unknown";
    const oa = originAgg.get(origin) ?? { prompts: new Set<string>(), turns: 0, cost: 0 };
    oa.turns++; oa.cost += t.cost.totalCost;
    originAgg.set(origin, oa);
    const effort = t.effort ?? "unknown";
    const ea = effortAgg.get(effort) ?? { turns: 0, cost: 0, out: 0 };
    ea.turns++; ea.cost += t.cost.totalCost; ea.out += t.usage.output_tokens;
    effortAgg.set(effort, ea);
    if (!t.promptId) { unattributedTurns++; unattributedCost += t.cost.totalCost; continue; }
    const key = `${t.sessionId}\u0000${t.promptId}`;
    oa.prompts.add(key);
    const pa = promptAgg.get(key) ?? { cost: 0, turns: 0, tools: 0, origin: t.promptOrigin };
    pa.cost += t.cost.totalCost; pa.turns++; pa.tools += t.toolUseCount ?? 0;
    promptAgg.set(key, pa);
  }
  const pv = [...promptAgg.values()];
  const sortedOf = (f: (p: (typeof pv)[number]) => number) => pv.map(f).sort((a, b) => a - b);
  const pc = sortedOf((p) => p.cost), pt = sortedOf((p) => p.turns), pk = sortedOf((p) => p.tools);
  const prompts = {
    count: pv.length,
    totalCost: pv.reduce((a, p) => a + p.cost, 0),
    medianCost: percentile(pc, 50), p90Cost: percentile(pc, 90), maxCost: pc.length ? pc[pc.length - 1]! : 0,
    medianApiTurns: percentile(pt, 50), p90ApiTurns: percentile(pt, 90),
    medianToolCalls: percentile(pk, 50), p90ToolCalls: percentile(pk, 90),
    unattributedTurns, unattributedCost,
  };
  const byOrigin: OriginRow[] = [...originAgg.entries()]
    .map(([origin, o]) => ({ origin, prompts: o.prompts.size, turns: o.turns, cost: o.cost, costShare: totalCost > 0 ? o.cost / totalCost : 0 }))
    .sort((a, b) => b.cost - a.cost);
  const byEffort: EffortRow[] = [...effortAgg.entries()]
    .map(([effort, e]) => ({ effort, turns: e.turns, cost: e.cost, outputTokens: e.out, costShare: totalCost > 0 ? e.cost / totalCost : 0 }))
    .sort((a, b) => b.cost - a.cost);

  // ── Permissions + bash health ───────────────────────────────────────────────
  let permTotal = 0, autoApproved = 0, manualApproved = 0, rejected = 0;
  let bashTimeouts = 0, bashLargeOutputs = 0;
  for (const s of sessions) {
    for (const [k, v] of Object.entries(s.meta.permissionDecisions ?? {})) {
      const [decision, ...rest] = k.split("/");
      const source = rest.join("/");
      permTotal += v;
      if (decision === "reject") rejected += v;
      else if (decision === "accept") { if (source === "config") autoApproved += v; else manualApproved += v; }
    }
    bashTimeouts += s.meta.bashTimeouts ?? 0;
    bashLargeOutputs += s.meta.bashLargeOutputs ?? 0;
  }
  const permissions = { total: permTotal, autoApproved, manualApproved, rejected, manualRate: permTotal > 0 ? (manualApproved / permTotal) * 100 : 0 };
  const bashCalls = calls["Bash"] ?? 0;
  const bashHealth = { calls: bashCalls, timeouts: bashTimeouts, largeOutputs: bashLargeOutputs, timeoutRate: bashCalls > 0 ? (bashTimeouts / bashCalls) * 100 : 0 };

  return {
    cadence,
    byHour,
    byWeekday,
    hourWeekday,
    modelSwitching: {
      totalSessions,
      sessionsWithMultipleModels,
      multiModelPct: totalSessions > 0 ? (sessionsWithMultipleModels / totalSessions) * 100 : 0,
      switchEvents,
    },
    subagentShare: {
      mainCost,
      subagentCost,
      subagentCostPct: mainCost + subagentCost > 0 ? (subagentCost / (mainCost + subagentCost)) * 100 : 0,
      mainTokens,
      subagentTokens,
    },
    cacheMiss: { totalMissTokens, estWastedCost, turnsAffected, byReason },
    thinkingDrops,
    latency,
    ephemeral: {
      total5mTokens,
      total1hTokens,
      pct5m: ephTotal > 0 ? (total5mTokens / ephTotal) * 100 : 0,
    },
    hooks: {
      totalInvocations: hookInvocations,
      totalErrors: hookErrors,
      errorRate: hookInvocations > 0 ? (hookErrors / hookInvocations) * 100 : 0,
      totalDurationMs: hookDurationMs,
      avgDurationMs: hookInvocations > 0 ? hookDurationMs / hookInvocations : 0,
    },
    queue: { totalQueued, sessionsWithQueue, systemMessages, absorbedMidTurn },
    context, prompts, byOrigin, byEffort, permissions, bashHealth,
    permissionModes: buildPermissionModeStats(sessions),
    turnDuration,
    thinking: {
      thinkingTokens,
      outputTokens,
      share: outputTokens > 0 ? thinkingTokens / outputTokens : 0,
      estimatedCost: thinkingCost,
    },
    toolReliability,
    toolErrorRate: totalCalls > 0 ? (totalErrs / totalCalls) * 100 : 0,
    permissionDenials,
    apiErrors,
  };
}
