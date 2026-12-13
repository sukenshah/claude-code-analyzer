export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
}

export interface CostBreakdown {
  inputCost: number;
  outputCost: number;
  cacheWriteCost: number;
  cacheReadCost: number;
  totalCost: number;
}

export interface TurnRecord {
  uuid: string;
  promptId?: string;
  parentUuid: string | null;
  sessionId: string;
  projectKey: string;
  timestamp: string;
  model: string;
  usage: TokenUsage;
  cost: CostBreakdown;
  isSubagent: boolean;
  agentId: string | null;
  messageId?: string | null;
  thinkingTokens?: number;
}

export type TimelineEventKind = "recap" | "title" | "custom_title" | "agent_name" | "compaction" | "prompt" | "segment";

export interface TimelineEvent {
  ts: string;
  kind: TimelineEventKind;
  text?: string;
  promptId?: string;
  origin?: string;
  trigger?: string;
  preTokens?: number;
  postTokens?: number;
}

export interface SessionMeta {
  aiTitle: string | null;
  entrypoint: string | null;
  gitBranch: string | null;
  permissionMode: string | null;
  permissionTimeline?: PermissionModeChange[];
  fileChurn?: FileChurnEntry[];
  version: string | null;
  mcpTools: string[];
  mcpToolCalls: Record<string, number>;
  compactEvents: CompactEvent[];
  limitHitCount: number;
  apiErrorCount?: number;
  backgroundTasks?: { id: string; kind: string; status: string; startTs?: string; endTs?: string; durationMs?: number; description?: string }[];
  scheduledFires?: { ts: string; schedule?: string; taskId?: string; promptId?: string }[];
  turnDurationsMs?: number[];
  latency?: { main: LatencyPart; subagent: LatencyPart };
  toolCalls?: Record<string, number>;
  toolErrors?: Record<string, number>;
  permissionDenials?: Record<string, number>;
  reportedCost?: ReportedCost | null;
  timeline?: TimelineEvent[];
  artifacts?: ArtifactMeta[];
}

export interface ArtifactMeta {
  slug: string;
  title?: string;
  url?: string;
  firstTs: string;
  lastTs: string;
  versions: number;
  actions: Record<string, number>;
  promptIds: string[];
}

export interface ReportedCost {
  costUsd: number;
  apiDurationMs: number;
  toolDurationMs: number;
  wallDurationMs: number;
  linesAdded: number;
  linesRemoved: number;
  segments: number;
  coveredThrough: string | null;
  // Per process segment: turns inside some [start, coveredThrough] window are in the report.
  windows?: Array<{ start: string | null; coveredThrough: string | null }>;
  byModel: Record<string, { costUsd: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>;
}

export interface CompactEvent {
  timestamp: string;
  trigger: string;
  preTokens: number;
  postTokens: number;
  durationMs: number;
  idle?: boolean;
  reattachedFiles?: number;
  reattachedChars?: number;
  reattachedTokens?: number;
  reattachedRefs?: number;
}

export interface FileChurnEntry { path: string; edits: number; prompts: string[]; snapshots: number; reverts: number }

export interface PermissionModeChange { ts: string; mode: string; source: string }

/** One UTC day of a session's usage. */
export interface SessionDaily { cost: number; input: number; output: number; cacheCreate: number; cacheRead: number }

export interface SessionSummary {
  sessionId: string;
  projectKey: string;
  projectName: string;
  firstTimestamp: string;
  lastTimestamp: string;
  turnCount: number;
  totals: TokenUsage;
  totalCost: number;
  hasSubagents: boolean;
  subagentCount: number;
  meta: SessionMeta;
  /** Usage by UTC date (YYYY-MM-DD); present on /api/projects/<key> sessions. */
  daily?: Record<string, SessionDaily>;
}

export interface SubagentInfo {
  sessionId: string;
  projectKey: string;
  projectName: string;
  agentId: string;
  agentType: string;
  description: string | null;
  requestedModel: string | null;
  pickedEffortModel: string | null;
  requestShape: string | null;
  isBuiltIn: boolean | null;
  finished: boolean | null;
  actualModels: string[];
  turns: number;
  cost: number;
  tokens: number;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  modelMismatch: boolean;
}

export interface ModelReconciliation {
  model: string;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
}

// Analyzer's reconcileSession(): computed cost of reported turns vs Claude Code's cost-state.
export interface SessionReconciliation {
  sessionId: string;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
  unreportedTailCost: number;
  coveredThrough: string | null;
  segments: number;
  unknownModelCost: boolean;
  byModel: ModelReconciliation[];
}

export interface SessionDetail extends Omit<SessionSummary, "turnCount"> {
  turns: TurnRecord[];
  subagents?: SubagentInfo[];
  // Null when the session has no cost-state records.
  reconciliation?: SessionReconciliation | null;
  driftThresholdPct?: number;
}

export interface ClaudeMdFile {
  filePath: string;
  relativePath: string;
  sizeBytes: number;
  estimatedTokens: number;
  perSessionCostUsd: number;
}

export interface ClaudeMdSummary {
  files: ClaudeMdFile[];
  totalEstimatedTokens: number;
  totalPerSessionCostUsd: number;
}

export interface MemoryEntry {
  fileName: string;
  slug: string;
  name: string;
  description: string | null;
  type: string | null;
  originSessionId: string | null;
  modified: string;
  sizeBytes: number;
  estimatedTokens: number;
  bodyHtml: string;
  links: string[];
  deadLinks: string[];
  linkedFrom: string[];
  inIndex: boolean;
}

export interface MemoryIndex {
  relativePath: string;
  contentHtml: string;
  sizeBytes: number;
  estimatedTokens: number;
  entries: Array<{ title: string; target: string; hook: string | null; resolved: string | null }>;
}

export interface ProjectMemory {
  exists: boolean;
  indexes: MemoryIndex[];
  memories: MemoryEntry[];
  byType: Record<string, number>;
  totalTokens: number;
  issues: {
    deadLinks: Array<{ from: string; target: string }>;
    orphans: string[];
    brokenIndexEntries: Array<{ index: string; target: string }>;
  };
}

export interface ProjectSummary {
  projectKey: string;
  projectName: string;
  projectPath: string;
  sessionCount: number;
  totals: TokenUsage;
  totalCost: number;
  limitHitCount: number;
}

export interface ProjectDetail extends ProjectSummary {
  sessions: SessionSummary[];
  claudeMd: ClaudeMdSummary;
}

export interface ToolUse {
  name: string;
  title?: string;
}

export interface RawMessage {
  uuid: string;
  type: "user" | "assistant" | "system" | "summary" | "tool_output";
  subtype?: "compact" | "api_error" | "limit_reached";
  timestamp: string;
  text: string | null;
  toolUses: ToolUse[];
  model?: string;
  command?: string;
  hookResult?: string;
  systemCaveat?: string;
  compactMeta?: { trigger: string; preTokens: number; postTokens: number };
  apiError?: { code?: string; status?: number; retryAttempt?: number; maxRetries?: number };
  toolName?: string;
  parentAssistantUuid?: string;
}

export interface AppConfig {
  claudeProjectsDir: string | null;
  resolvedDir: string | null;
  candidates: string[];
  found: boolean;
}

export interface ActiveSession {
  sessionId: string;
  projectKey: string;
  projectName: string;
  aiTitle: string | null;
  turnCount: number;
  totalCost: number;
  totals: TokenUsage;
  lastTimestamp: string;
  lastModifiedMs: number;
  secondsAgo: number;
  gitBranch: string | null;
  entrypoint: string | null;
  /** "busy" | "idle" | "ended" from the session registry; "active" from the mtime fallback. */
  state?: "busy" | "idle" | "ended" | "stale" | "active";
  pid?: number;
  source?: "registry" | "mtime";
}

export interface LongTermDay {
  date: string;
  source: "stats-cache" | "jsonl" | "both";
  tokens: number;
  statsTokens?: number;
  jsonlTokens?: number;
  cost?: number;
  messageCount?: number;
  sessionCount?: number;
  toolCallCount?: number;
}

export interface LongTermHistory {
  available: boolean;
  lastComputedDate: string;
  firstDate: string;
  lastDate: string;
  days: LongTermDay[];
  months: Array<{ month: string; tokens: number; cost: number; days: number; statsOnlyDays: number }>;
  statsOnlyDays: number;
  bothDays: number;
  jsonlOnlyDays: number;
}

export interface DailyStats {
  date: string;
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  cost: number;
}

export interface GlobalSummary {
  projectCount: number;
  sessionCount: number;
  turnCount: number;
  totals: TokenUsage;
  totalCost: number;
  byModel: Record<string, { usage: TokenUsage; cost: number }>;
  dailyStats: DailyStats[];
  limitHitCount: number;
}

export interface LatencyPart {
  thinkingMs: number;
  thinkingBlocks: number;
  toolInputStreamMs: number;
  toolInputStreams: number;
  toolExecMs: number;
  toolExecWallMs: number;
  toolExecCount: number;
  toolExecIgnored: number;
  toolExecByTool: Record<string, { count: number; totalMs: number; maxMs: number }>;
}

export interface InstructionFileRow {
  path: string;
  basename: string;
  relDir: string;
  kind: string;
  scope: string;
  sessions: number;
  loads: number;
  nestedLoads: number;
  subagentLoads: number;
  avgTokens: number;
  maxTokens: number;
}

export interface ProjectInstructionLoads {
  projectKey: string;
  projectName: string;
  totalSessions: number;
  sessionsWithLoads: number;
  files: InstructionFileRow[];
  avgSessionTokens: number;
  avgSessionClaudeMdTokens: number;
  avgSessionReinjectedTokens: number;
  avgSessionClaudeMdReinjectedTokens: number;
  estimatedTokens: number;
  deltaTokens: number | null;
  deltaPct: number | null;
  hasLogs: boolean;
}

export interface InstructionLoadAnalytics {
  projects: ProjectInstructionLoads[];
  totals: {
    sessionsWithLoads: number;
    totalSessions: number;
    byKind: Record<string, number>;
    byScope: Record<string, number>;
    byTrigger: Record<string, number>;
  };
}
