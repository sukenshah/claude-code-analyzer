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
  parentUuid: string | null;
  sessionId: string;
  projectKey: string;
  timestamp: string;
  model: string;
  usage: TokenUsage;
  cost: CostBreakdown;
  isSubagent: boolean;
  agentId: string | null;
  sourceFile: string;
  // Cache-invalidation diagnostics (from message.diagnostics): tokens that missed
  // the prompt cache and the reason the cache was busted (e.g. "tools_changed").
  cacheMissTokens: number;
  cacheMissReason: string | null;
  // Ephemeral cache-creation split by TTL bucket (from usage.cache_creation).
  ephemeral5mTokens: number;
  ephemeral1hTokens: number;
  // API response id (message.id); one response spans several JSONL lines. Null if absent.
  messageId: string | null;
  // Thinking tokens (usage.output_tokens_details.thinking_tokens), a subset of output_tokens.
  thinkingTokens: number;
  // Prompt this turn answers (latest user-line promptId) and that prompt's origin
  // (human, peer, task_notification, scheduled, auto_continuation, coordinator, ...).
  promptId: string | null;
  promptOrigin: string | null;
  // tool_use blocks across all lines of this API response.
  toolUseCount: number;
  // Reasoning effort level on the assistant line (e.g. "high").
  effort: string | null;
}

export interface SessionRecord {
  sessionId: string;
  projectKey: string;
  projectName: string;
  firstTimestamp: string;
  lastTimestamp: string;
  turns: TurnRecord[];
  totals: TokenUsage;
  totalCost: number;
  hasSubagents: boolean;
  subagentCount: number;
  meta: SessionMeta;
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

export interface ProjectRecord {
  projectKey: string;
  projectName: string;
  projectPath: string;
  sessionCount: number;
  sessions: SessionRecord[];
  totals: TokenUsage;
  totalCost: number;
  claudeMd: ClaudeMdSummary;
  limitHitCount: number;
}

export interface CompactEvent {
  timestamp: string;
  trigger: string;
  preTokens: number;
  postTokens: number;
  durationMs: number;
  // Thread the compaction happened in (v17): subagent files carry their own agentId.
  isSubagent?: boolean;
  agentId?: string | null;
  // Compaction quality (v15). idle: Claude Code noted "Compacted while idle" (user was away) vs mid-work.
  idle?: boolean;
  // Files re-attached with content after the boundary (attachment type `file`) and their size.
  reattachedFiles?: number;
  reattachedChars?: number;
  reattachedTokens?: number;
  // Path-only re-attachments (attachment type `compact_file_reference`); carry no size.
  reattachedRefs?: number;
}

// One permission-mode change: `source` is the record that revealed it (permission-mode, user, auto_mode).
export interface PermissionModeChange {
  ts: string;
  mode: string;
  source: string;
}

// Claude Code's own cost accounting, from `cost-state` records. Cumulative per process
// (startTime) and reset on resume, so the session value sums the last record of each segment.
export interface ReportedModelCost {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ReportedCost {
  costUsd: number;
  apiDurationMs: number;
  toolDurationMs: number;
  wallDurationMs: number;
  linesAdded: number;
  linesRemoved: number;
  segments: number;
  // Latest record timestamp logged before the final cost-state record. Turns
  // after it (a still-running process) are not yet in the report. Null if unknown.
  coveredThrough: string | null;
  // One window per process segment: turns inside some window are in the report; turns
  // outside every window (e.g. after a crashed process's last flush) are the unreported tail.
  windows: ReportedWindow[];
  // cost-state `hasUnknownModelCost`: that Claude Code version had no price for some model and used a
  // fallback rate (e.g. 2.1.319 priced claude-fable-5-2 at Opus 5.5 rates), so its costUSD is unreliable.
  unknownModelCost?: boolean;
  byModel: Record<string, ReportedModelCost>;
}

// Time span one process segment's final cost-state record covers.
export interface ReportedWindow {
  // Process start (cost-state `startTime`) as ISO; null if absent (covers from the beginning).
  start: string | null;
  // Latest record timestamp seen before that segment's last cost-state flush.
  coveredThrough: string | null;
}

export type TimelineEventKind = "recap" | "title" | "custom_title" | "agent_name" | "compaction" | "prompt" | "segment";

// One entry in a session's story, drawn from Claude Code's own records. `text` is truncated.
export interface TimelineEvent {
  ts: string;
  kind: TimelineEventKind;
  text?: string;
  // prompt: promptId and origin (human, peer, task_notification, ...)
  promptId?: string;
  origin?: string;
  // compaction: copied from the matching CompactEvent
  trigger?: string;
  preTokens?: number;
  postTokens?: number;
}

export interface SessionMeta {
  aiTitle: string | null;
  entrypoint: string | null;
  gitBranch: string | null;
  permissionMode: string | null;
  // Mode changes over the session (consecutive duplicates dropped, bounded).
  permissionTimeline?: PermissionModeChange[];
  // Number of `command_permissions` attachments (allowed-tools lists applied by a command/skill).
  commandPermissionEvents?: number;
  version: string | null;
  mcpTools: string[];
  mcpToolCalls: Record<string, number>;
  compactEvents: CompactEvent[];
  limitHitCount: number;
  // Hook telemetry from attachment records (hook_success / hook_non_blocking_error /
  // async_hook_response): how many hooks fired, how many failed, total wall-clock added.
  hookInvocations: number;
  hookErrors: number;
  hookDurationMs: number;
  // Count of queue-operation (enqueue) records — user queued messages while Claude was busy.
  queuedMessages: number;
  // System-generated enqueues (task notifications, agent messages) and mid-turn absorbed removals.
  queuedSystemMessages: number;
  queueAbsorbedMidTurn: number;
  // Permission decisions keyed `${decision}/${source}`.
  permissionDecisions: Record<string, number>;
  // Bash tool results that timed out / persisted large output to disk.
  bashTimeouts: number;
  bashLargeOutputs: number;
  // Client-generated API error notices ("API Error ...", isApiErrorMessage).
  apiErrorCount: number;
  // Per-turn wall-clock durations from system/turn_duration records.
  turnDurationsMs: number[];
  // Every assistant tool_use by tool name, and tool_result is_error counts by tool name.
  toolCalls: Record<string, number>;
  toolErrors: Record<string, number>;
  // User-line toolDenialKind counts (automode-blocked, permission-rule, user-rejected, ...).
  permissionDenials: Record<string, number>;
  // Claude Code's self-reported cost; null when the log has no cost-state records (older versions).
  reportedCost?: ReportedCost | null;
  // Thinking-block drops (prefix changes) joined to the API turn that paid for the cache rebuild.
  thinkingDrops?: ThinkingDropEvent[];
  // Where wall-clock time went: thinking, tool-input streaming, and derived tool execution.
  latency?: LatencyMeta;
  // Recaps, title changes, agent names, compactions, prompt starts and process segments, ordered by time.
  timeline?: TimelineEvent[];
  // Skill invocations (Skill tool calls and invoked_skills attachments) and skill-listing injections.
  skills?: SkillMeta;
  // Instruction/memory files Claude Code actually injected (instructions + nested_memory attachments), deduped with counts.
  instructionLoads?: InstructionLoad[];
  // Artifacts (published pages/docs) this session touched via artifact tools and frame-link records, keyed by slug.
  artifacts?: ArtifactMeta[];
  // Background shell/agent tasks seen via task_status attachments, deduped by task id (latest status wins).
  backgroundTasks?: BackgroundTaskMeta[];
  // Scheduled/cron task fires (system/scheduled_task_fire records), bounded.
  scheduledFires?: ScheduledFireMeta[];
  // Exact number of scheduled fires seen (scheduledFires keeps only the newest MAX_SCHEDULED_FIRES).
  scheduledFireCount?: number;
  // Cron task definitions carried across resume (session_cron_carry attachments), deduped by id.
  cronTasks?: CronTaskMeta[];
  // Per-file edit activity (Edit/Write/MultiEdit/NotebookEdit tool calls + file-history snapshot versions), top files by edits.
  fileChurn?: FileChurnEntry[];
  // Aggregates of api-request / api-request-shape / api-request-route records.
  apiRequests?: ApiRequestMeta;
  // Context Claude Code injected besides the user prompt (hooks, tool listings, MCP instructions, agent listing). Sizes only.
  contextInjections?: ContextInjection[];
  // Files the user edited outside Claude (edited_text_file), top MAX_HUMAN_EDITS by count.
  humanEdits?: HumanEditEntry[];
}

export type ContextInjectionKind = "hook" | "tools" | "mcp" | "agents" | "skills";

export interface ContextInjection {
  kind: ContextInjectionKind;
  // hook: plugin id (or "(settings hook)"); tools: "deferred tools" / "surfaced tool schemas"; mcp: server name; agents: "agent listing"; skills: "skill listing".
  name: string;
  // Hook event (UserPromptSubmit, SessionStart, ...); empty for other kinds.
  event: string;
  // Subagent id when injected into a subagent's context, else null (main thread).
  agentId: string | null;
  // Aggregate over all occurrences of this (kind, name, event, agentId): number of injections and total chars.
  count: number;
  chars: number;
  // Epoch-second timestamp of each occurrence (ascending; capped, so may be shorter than count).
  ts: number[];
  // Per-occurrence chars parallel to ts, present only when the sizes differ (else chars / count each).
  charsEach?: number[];
}

export interface FileChurnEntry {
  // Project-relative when under the session cwd, else absolute.
  path: string;
  // Successful edit tool calls on this path.
  edits: number;
  // Distinct promptIds that edited it (capped).
  prompts: string[];
  // Distinct backed-up versions seen in file-history-snapshot records.
  snapshots: number;
  // Edits that exactly undo an earlier edit (old/new swapped) or Writes restoring earlier content (content hashes only).
  reverts: number;
  // Timestamps of the successful edits (first MAX_CHURN_EDIT_TS, ascending); used to date "Claude edited, then you touched up".
  editTs?: string[];
}

// edited_text_file attachments: the user changed a file outside Claude mid-session. Paths and times only, never content.
export interface HumanEditEntry {
  // Project-relative when under the session cwd, else absolute (same convention as FileChurnEntry).
  path: string;
  // All detected changes = shellCount + outsideCount.
  count: number;
  // Changes attributed to Claude's own Bash/git commands in the same thread (sed -i, prettier, cp, git checkout, ...).
  shellCount: number;
  // Changes with no same-thread Bash explanation: the user's own edits.
  outsideCount: number;
  firstTs: string;
  lastTs: string;
  // First outside (non-shell) change, "" when none.
  firstOutsideTs: string;
}

export interface ApiRequestMeta {
  count: number;
  // Model asked for in params.model.
  byModel: Record<string, number>;
  byQuerySource: Record<string, number>;
  byEffort: Record<string, number>;
  byThinking: Record<string, number>;
  byBeta: Record<string, number>;
  // `${provider}/${credential}` from api-request-route records.
  routes: Record<string, number>;
  routeCount: number;
  withContextEdits: number;
  maxTokensSum: number;
  maxTokensMax: number;
  // Shape-derived sizes (api-request-shape: system blocks + tool definitions), summed per request.
  shapedRequests: number;
  distinctShapes: number;
  toolCountSum: number;
  toolCountMax: number;
  toolCharsSum: number;
  toolCharsMax: number;
  systemCharsSum: number;
  systemCharsMax: number;
  // Requests whose next response (same file) came from a different model than requested, keyed "requested -> actual".
  mismatches: Record<string, number>;
  compared: number;
}

export interface CronTaskMeta {
  id: string;
  cron: string;
  recurring?: boolean;
  createdAt?: string;
}

export interface BackgroundTaskMeta {
  id: string;
  // shell | agent | other kinds as reported (taskType normalised: local_bash -> shell, local_agent/remote_agent -> agent)
  kind: string;
  // running | completed | failed | killed | ... as reported
  status: string;
  startTs?: string;
  endTs?: string;
  durationMs?: number;
  description?: string;
}

export interface ScheduledFireMeta {
  ts: string;
  schedule?: string;
  taskId?: string;
  promptId?: string;
}

export interface ArtifactMeta {
  // Artifact UUID when known (from publish/edit results), else the short id from a claude.ai/artifact/<id> URL.
  slug: string;
  title?: string;
  url?: string;
  firstTs: string;
  lastTs: string;
  // Successful publish/edit/create calls (each produces a version).
  versions: number;
  // Call counts by action: publish, edit, create, upload, copy, delete, open (Artifact tool), frame (frame-link).
  actions: Record<string, number>;
  // Prompts during which the artifact was touched (bounded).
  promptIds: string[];
  // True once a prompt id was dropped because the per-artifact cap was reached (cost may be understated).
  promptsTruncated?: boolean;
}

export type InstructionKind = "CLAUDE.md" | "CLAUDE.local.md" | "memory" | "rules" | "other";
export type InstructionScope = "user" | "project" | "ancestor" | "local" | "managed" | "nested" | "memory" | "other";
export type InstructionTrigger = "initial" | "nested" | "compaction" | "session_start";

export interface InstructionLoad {
  // First sighting of this (path, trigger, thread) combination.
  ts: string;
  path: string;
  kind: InstructionKind;
  scope: InstructionScope;
  // Size of the injected content (max across repeats) and tokens estimated via CHARS_PER_TOKEN.
  chars: number;
  tokens: number;
  trigger: InstructionTrigger;
  isSubagent: boolean;
  // How many times this exact load was seen (repeats are deduped, not dropped).
  count: number;
}

export type SkillInvocationSource = "tool" | "attachment";

export interface SkillInvocation {
  ts: string;
  skill: string;
  // Plugin prefix of "plugin:skill" names; otherwise "builtin" (bundled Claude Code skill) or "user".
  plugin: string;
  promptId: string | null;
  source: SkillInvocationSource;
}

// skill_listing attachments: the available-skills list Claude Code injects into context.
export interface SkillListingMeta {
  // Listings injected (initial + delta) and how many of those were the full initial listing.
  events: number;
  initialEvents: number;
  // Total chars injected across all listings, and the largest single listing.
  chars: number;
  maxChars: number;
  // Largest skillCount seen on one listing.
  maxSkillCount: number;
  // Union of skill names listed.
  names: string[];
}

export interface SkillMeta {
  invocations: SkillInvocation[];
  listing: SkillListingMeta;
}

// Latency for one thread kind. Main-thread files and subagent files are kept apart because
// subagents run in parallel with the main thread, so their time cannot share its wall-clock denominator.
export interface LatencyPart {
  thinkingMs: number;
  thinkingBlocks: number;
  toolInputStreamMs: number;
  toolInputStreams: number;
  // Summed per-call execution time: parallel calls overlap, so this can exceed wall time.
  toolExecMs: number;
  // Wall-clock union of [tool_use ts, tool_result ts] intervals within one file (parallel calls counted once).
  toolExecWallMs: number;
  toolExecCount: number;
  // Tool-result gaps dropped as negative or over 30 minutes (session breaks).
  toolExecIgnored: number;
  toolExecByTool: Record<string, { count: number; totalMs: number; maxMs: number }>;
}

export interface LatencyMeta {
  main: LatencyPart;
  subagent: LatencyPart;
}

export interface ThinkingDropEvent {
  timestamp: string;
  model: string;
  querySource: string | null;
  reason: string | null;
  reasonCounts: Record<string, number>;
  blocksDropped: number;
  turnsDropped: number;
  blocksSent: number;
  changeKinds: string[];
  turnUuid: string | null;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  cacheWriteCost: number;
  estWasteCost: number;
  cacheMissReason: string | null;
}

export interface ScanEntry {
  sessionId: string;
  projectKey: string;
  filePath: string;
  isSubagent: boolean;
  agentId: string | null;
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
