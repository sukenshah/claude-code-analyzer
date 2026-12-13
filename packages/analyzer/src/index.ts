import { statSync } from "fs";
import { scanProjects, extractProjectPaths, getProjectName } from "./scanner.js";
import { resetDiskBudget } from "./artifact-disk.js";
import { beginScan, setScanProgress, endScan, failScan, getScanProgress } from "./progress.js";
import { parseFile } from "./parser.js";
import { aggregateToSessions, aggregateToProjects, buildGlobalSummary, mergeMeta } from "./aggregator.js";
import { isFileCached, saveTurns, loadCachedTurns, loadCachedMeta } from "./cache.js";
import { buildSubagentInfos } from "./subagents.js";
import { readLiveSessions } from "./live-sessions.js";
import type { LiveSessionEntry } from "./live-sessions.js";
import type { SubagentInfo } from "./subagents.js";
import type { TurnRecord, SessionRecord, ProjectRecord, GlobalSummary, SessionMeta } from "./types.js";

export type { TurnRecord, SessionRecord, ProjectRecord, GlobalSummary };
export type { TokenUsage, CostBreakdown, DailyStats, ScanEntry, ClaudeMdFile, ClaudeMdSummary, SessionMeta, CompactEvent, PermissionModeChange, ReportedCost, ReportedModelCost, ReportedWindow, ThinkingDropEvent, LatencyMeta, LatencyPart, TimelineEvent, TimelineEventKind, SkillMeta, ArtifactMeta, BackgroundTaskMeta, ScheduledFireMeta, CronTaskMeta, SkillInvocation, SkillListingMeta, SkillInvocationSource, InstructionLoad, InstructionKind, InstructionScope, InstructionTrigger, FileChurnEntry, ApiRequestMeta, ContextInjection, ContextInjectionKind, HumanEditEntry } from "./types.js";
export { calculateCost, sumUsage, sumCost, formatCost, estimateCacheMissCost, getModelPricing, isKnownModel, simulateCost } from "./cost.js";
export type { ModelPricing, CacheSplit } from "./cost.js";
export { buildEfficiencyInsights, buildPermissionModeStats, buildCompactionQuality, POST_COMPACT_TURNS } from "./analytics.js";
export { DEFAULT_DRIFT_THRESHOLD_PCT, buildCostReconciliation, reconcileSession, isTurnReported, addReportedCost } from "./reconcile.js";
export { buildSubagentInfos, buildSubagentAnalytics, readSubagentMeta, isModelMismatch } from "./subagents.js";
export type { SubagentInfo, SubagentMetaFile, SubagentAnalytics } from "./subagents.js";
export { filterSessions, clipSessions, promptCostsBySession } from "./prompt-cost.js";
export { buildSkillAnalytics } from "./skills.js";
export type { SkillAnalytics, SkillRow, SkillPluginRow, SkillListingOverhead, UnusedSkillRow } from "./skills.js";
export { buildBackgroundAnalytics, readScheduledJobs, resolveJobsDir } from "./background.js";
export type { BackgroundAnalytics, BackgroundKindRow, BackgroundTaskRow, OriginCostRow, JobRollupRow, ScheduledJob } from "./background.js";
export { buildCodeChurn, buildHumanEdits, readFileHistoryStats, sessionChurnRows, isThrash, mergeFileChurn, mergeHumanEdits } from "./churn.js";
export type { CodeChurn, ChurnFileRow, FileHistoryStats, HumanEdits, HumanEditRow } from "./churn.js";
export { buildApiRequestStats, mergeApiRequests, modelDiffers } from "./api-requests.js";
export type { ApiRequestStats } from "./api-requests.js";
export { buildArtifactAnalytics } from "./artifacts.js";
export { searchArtifacts, ARTIFACT_SEARCH_FIELDS } from "./artifact-search.js";
export type { ArtifactSearchOptions, ArtifactSearchResult, ArtifactSearchHit, ArtifactSnippet, ArtifactSearchField, ArtifactKindFilter, ArtifactRailRow } from "./artifact-search.js";
export { htmlToText, artifactTextPieces, artifactDiskFiles } from "./artifact-text.js";
export { readArtifactDiskFile, resetDiskBudget } from "./artifact-disk.js";
export type { ArtifactTextRow, ArtifactTextPiece, ArtifactTextKind } from "./artifact-text.js";
export type { ArtifactAnalytics, ArtifactRow, ArtifactSessionRow } from "./artifacts.js";
export { readPromptHistory, searchPrompts, encodeProjectKey, resolveHistoryFile } from "./history.js";
export type { HistoryEntry, PromptHit, PromptSearchOptions, PromptSearchResult } from "./history.js";
export { readLiveSessions, resolveSessionsDir, isPidAlive } from "./live-sessions.js";
export type { LiveSessionEntry } from "./live-sessions.js";
export { readStatsCache, buildLongTermHistory, resolveStatsCacheFile } from "./stats-cache.js";
export type { StatsCache, StatsCacheDay, LongTermHistory, LongTermDay, JsonlDay } from "./stats-cache.js";
export { skillPlugin } from "./parser.js";
export { buildInstructionLoadAnalytics } from "./instruction-loads.js";
export type { InstructionLoadAnalytics, InstructionFileRow, ProjectInstructionLoads } from "./instruction-loads.js";
export { readProjectMemory, parseFrontmatter } from "./memory.js";
export type { ProjectMemoryReport, MemoryEntry, MemoryIndex, MemoryIndexEntry } from "./memory.js";
export type { CostReconciliation, ModelReconciliation, SessionReconciliation } from "./reconcile.js";
export type {
  EfficiencyInsights, CadenceStats, TemporalBucket, HourWeekdayCell, CacheMissReasonRow, ToolReliabilityRow, PermissionDenialRow,
  ContextBucketRow, ContextTopSessionRow, OriginRow, EffortRow, ThinkingDropSummary, LatencySummary, LatencyThread,
  PermissionModeRow, PermissionModeStats, CompactionQuality, CompactionQualityRow, CompactionQualityGroup,
} from "./analytics.js";
export { getProjectName, getProjectPath, scanProjects, extractProjectPaths, resolveClaudeProjectsDir, getCandidateClaudeProjectsDirs } from "./scanner.js";
export { getScanProgress } from "./progress.js";
export type { ScanProgress, ScanPhase } from "./progress.js";
export { readConfig, writeConfig } from "./config.js";
export type { AnalyzerConfig } from "./config.js";

export type ActiveSessionRecord = SessionRecord & { lastModifiedMs: number };

function dedupTurnsByUuid(turns: TurnRecord[]): TurnRecord[] {
  const seen = new Map<string, TurnRecord>();
  const seenMsgIds = new Set<string>();
  for (const turn of turns) {
    if (seen.has(turn.uuid)) continue;
    if (turn.messageId) {
      if (seenMsgIds.has(turn.messageId)) continue;
      seenMsgIds.add(turn.messageId);
    }
    seen.set(turn.uuid, turn);
  }
  return [...seen.values()];
}

export async function getActiveSessions(thresholdMs = 10 * 60 * 1000, extraSessionIds?: Iterable<string>): Promise<ActiveSessionRecord[]> {
  const now = Date.now();
  const entries = scanProjects();

  // Collect mtime for every file
  const fileMtimes = new Map<string, number>();
  for (const e of entries) {
    try { fileMtimes.set(e.filePath, statSync(e.filePath).mtimeMs); } catch { /* skip */ }
  }

  // Sessions that have at least one recently-modified file
  const activeSessionIds = new Set<string>();
  for (const e of entries) {
    if (now - (fileMtimes.get(e.filePath) ?? 0) <= thresholdMs) activeSessionIds.add(e.sessionId);
  }
  if (extraSessionIds) for (const id of extraSessionIds) activeSessionIds.add(id);
  if (activeSessionIds.size === 0) return [];

  // Parse all files for active sessions; re-parse recently-changed ones
  const sessionEntries = entries.filter(e => activeSessionIds.has(e.sessionId));
  const allTurns: TurnRecord[] = [];
  const metaBySession = new Map<string, SessionMeta>();

  for (const entry of sessionEntries) {
    const isRecent = now - (fileMtimes.get(entry.filePath) ?? 0) <= thresholdMs;
    let turns: TurnRecord[];
    let meta: SessionMeta;

    if (!isRecent && isFileCached(entry.filePath)) {
      turns = loadCachedTurns(entry.filePath);
      meta = loadCachedMeta(entry.filePath);
    } else {
      const parsed = await parseFile(entry);
      turns = parsed.turns;
      meta = parsed.meta;
      saveTurns(entry.filePath, entry.sessionId, entry.projectKey, entry.isSubagent, entry.agentId, turns, meta, parsed.artifactTexts);
    }

    allTurns.push(...turns);
    const existing = metaBySession.get(entry.sessionId);
    metaBySession.set(entry.sessionId, existing ? mergeMeta(existing, meta) : meta);
  }

  const sessions = aggregateToSessions(dedupTurnsByUuid(allTurns), metaBySession);

  // Max mtime per session
  const sessionMtimes = new Map<string, number>();
  for (const e of sessionEntries) {
    const mtime = fileMtimes.get(e.filePath) ?? 0;
    if (mtime > (sessionMtimes.get(e.sessionId) ?? 0)) sessionMtimes.set(e.sessionId, mtime);
  }

  return [...sessions.values()]
    .map(s => ({ ...s, lastModifiedMs: sessionMtimes.get(s.sessionId) ?? 0 }))
    .sort((a, b) => b.lastModifiedMs - a.lastModifiedMs);
}

export type LiveState = "busy" | "idle" | "ended" | "stale";
export interface LiveSessionView {
  entry: LiveSessionEntry;
  state: LiveState; // dead pid => "ended" (exited or crashed; registry file left behind); pid alive but no activity for 6h+ => "stale" (pid reuse, treated as ended)
  /** Matched JSONL session (cost so far etc.); undefined when the sessionId has no log yet. */
  session?: ActiveSessionRecord;
}

/**
 * Sessions from the session registry joined to JSONL by sessionId. Live (pid alive) entries always;
 * dead-pid entries only when updated within `endedWithinMs` (default 24h).
 */
export async function getLiveSessionView(endedWithinMs = 24 * 3600_000): Promise<LiveSessionView[]> {
  const now = Date.now();
  const mtimes = new Map<string, number>();
  for (const se of scanProjects()) {
    try { const m = statSync(se.filePath).mtimeMs; if (m > (mtimes.get(se.sessionId) ?? 0)) mtimes.set(se.sessionId, m); } catch { /* skip */ }
  }
  const entries = readLiveSessions(undefined, { now, jsonlMtimeMs: (id) => mtimes.get(id) ?? null }).filter((e) => e.alive || now - Math.max(e.updatedAt, e.startedAt) <= endedWithinMs);
  if (entries.length === 0) return [];
  const sessions = await getActiveSessions(0, entries.map((e) => e.sessionId));
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  return entries.map((entry) => ({
    entry,
    state: entry.state === "stale" ? "stale" : !entry.alive ? "ended" : entry.status === "busy" ? "busy" : "idle",
    session: byId.get(entry.sessionId),
  }));
}

export interface AnalysisResult {
  projects: Map<string, ProjectRecord>;
  sessions: Map<string, SessionRecord>;
  allTurns: TurnRecord[];
  summary: GlobalSummary;
  newFilesScanned: number;
  subagents: SubagentInfo[];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function analyze(forceRefresh = false): Promise<AnalysisResult> {
  beginScan();
  resetDiskBudget();
  try {
    return await analyzeInner(forceRefresh);
  } catch (e) {
    failScan();
    throw e;
  }
}

async function analyzeInner(forceRefresh: boolean): Promise<AnalysisResult> {
  // Test/demo aid: slow each file down so the first-run splash can be observed.
  const delayMs = Number(process.env.CLAUDE_ANALYZER_SCAN_DELAY_MS) || 0;
  const entries = scanProjects();
  setScanProgress({ phase: "parsing", total: entries.length });
  const allTurns: TurnRecord[] = [];
  const metaBySession = new Map<string, SessionMeta>();
  let newFilesScanned = 0;

  for (const entry of entries) {
    setScanProgress({ currentProject: getProjectName(entry.projectKey) });
    if (delayMs) await sleep(delayMs);
    let turns: TurnRecord[];
    let meta: SessionMeta;
    if (!forceRefresh && isFileCached(entry.filePath)) {
      turns = loadCachedTurns(entry.filePath);
      meta = loadCachedMeta(entry.filePath);
    } else {
      const parsed = await parseFile(entry);
      turns = parsed.turns;
      meta = parsed.meta;
      saveTurns(entry.filePath, entry.sessionId, entry.projectKey, entry.isSubagent, entry.agentId, turns, meta, parsed.artifactTexts);
      newFilesScanned++;
    }
    const p = getScanProgress();
    setScanProgress({ done: p.done + 1, parsed: newFilesScanned });
    allTurns.push(...turns);

    // Merge metadata across files belonging to the same session (main + subagents)
    const existing = metaBySession.get(entry.sessionId);
    metaBySession.set(entry.sessionId, existing ? mergeMeta(existing, meta) : meta);
  }

  setScanProgress({ phase: "aggregating", currentProject: null });
  const projectPaths = extractProjectPaths(entries);
  const dedupedTurns = dedupTurnsByUuid(allTurns);
  const sessions = aggregateToSessions(dedupedTurns, metaBySession);
  const projects = aggregateToProjects(sessions, projectPaths);
  const summary = buildGlobalSummary(projects, dedupedTurns);

  const subagents = buildSubagentInfos(entries, dedupedTurns);

  endScan();
  return { projects, sessions, allTurns: dedupedTurns, summary, newFilesScanned, subagents };
}
export { buildContextTax } from "./context-tax.js";
export type { ContextTax, ContextTaxSource, ContextTaxSession, ContextTaxKind, ContextTaxKindRow } from "./context-tax.js";
export { buildRecommendations } from "./recommendations.js";
export type { Recommendation, RecommendationOpts, RecommendationCategory, RecommendationConfidence, RecommendationEvidence } from "./recommendations.js";
