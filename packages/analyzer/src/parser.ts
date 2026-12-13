import { createReadStream } from "fs";
import { createHash } from "crypto";
import { createInterface } from "readline";
import { calculateCost, estimateCacheMissCost } from "./cost.js";
import { addReportedCost } from "./reconcile.js";
import { CHARS_PER_TOKEN } from "./claude-md.js";
import { recordTaskStatus, recordScheduledFire, recordCronCarry } from "./background.js";
import { aggregateInjections, type InjectionOccurrence } from "./injections.js";
import { EDIT_TOOLS, bashPathTokens, tokenKeys, SHELL_FALLBACK_MS, MAX_CHURN_PROMPTS, MAX_CHURN_EDIT_TS, MAX_HUMAN_EDITS, MAX_EDIT_HISTORY, relPath, absPath, emptyChurn, capChurn } from "./churn.js";
import { emptyApiRequests, bump, modelDiffers } from "./api-requests.js";
import { artifactTextPieces, artifactDiskFiles, MAX_ARTIFACT_TEXT_ROWS } from "./artifact-text.js";
import { readArtifactDiskFile, diskIndexEnabled, MAX_DISK_BYTES_PER_PARSE } from "./artifact-disk.js";
import type { ArtifactTextRow, ArtifactTextPiece } from "./artifact-text.js";
import type { FileChurnEntry, PermissionModeChange, CronTaskMeta, BackgroundTaskMeta, ScheduledFireMeta, ArtifactMeta, TurnRecord, ScanEntry, SessionMeta, LatencyMeta, LatencyPart, CompactEvent, ReportedCost, TimelineEvent, SkillInvocation, SkillMeta, InstructionLoad, ContextInjectionKind, HumanEditEntry } from "./types.js";

interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
  output_tokens_details?: { thinking_tokens?: number };
}

interface RawDiagnostics {
  cache_miss_reason?: { type?: string; cache_missed_input_tokens?: number };
  cache_missed_input_tokens?: number;
}

interface RawLine {
  type?: string;
  cwd?: string;
  subtype?: string;
  uuid?: string;
  parentUuid?: string;
  sessionId?: string;
  timestamp?: string;
  aiTitle?: string;
  customTitle?: string;
  agentName?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  entrypoint?: string;
  gitBranch?: string;
  permissionMode?: string;
  version?: string;
  operation?: string;
  durationMs?: number;
  hookCount?: number;
  hookErrors?: unknown[];
  isApiErrorMessage?: boolean;
  toolDenialKind?: unknown;
  promptId?: string;
  turnOrigin?: unknown;
  origin?: unknown;
  effort?: unknown;
  content?: string;
  reason?: string;
  permissionDecision?: { decision?: string; source?: string; reasonType?: string };
  toolUseResult?: unknown;
  attachment?: {
    type?: string;
    hookEvent?: string;
    addedNames?: string[];
    exitCode?: number;
    durationMs?: number;
    requestId?: string;
    model?: string;
    querySource?: string;
    thinkingBlocksSent?: number;
    thinkingTurnsSent?: number;
    newlyDropped?: { blockCount?: number; turnCount?: number; reason?: string; reasonCounts?: Record<string, number> };
    clientChange?: { kinds?: string | string[] };
    skills?: Array<{ name?: string }>;
    names?: string[];
    skillCount?: number;
    isInitial?: boolean;
    content?: string | { content?: string; path?: string; type?: string; file?: { content?: string } };
    path?: string;
    reason?: string;
    files?: Array<{ path?: string; type?: string; content?: string }>;
    hookName?: string;
    filename?: string;
    hookKinds?: string[];
    addedLines?: string[];
    addedBlocks?: string[];
    surfacedDefinitions?: unknown[];
  };
  requestId?: string;
  thinkingDurationMs?: number;
  toolInputStreamMs?: number;
  startTime?: number;
  totalCostUSD?: number;
  totalAPIDuration?: number;
  totalToolDuration?: number;
  totalDuration?: number;
  totalLinesAdded?: number;
  totalLinesRemoved?: number;
  hasUnknownModelCost?: boolean;
  modelUsage?: Record<string, {
    costUSD?: number; inputTokens?: number; outputTokens?: number;
    cacheReadInputTokens?: number; cacheCreationInputTokens?: number;
  }>;
  compactMetadata?: { trigger?: string; preTokens?: number; postTokens?: number; durationMs?: number };
  message?: {
    id?: string;
    model?: string;
    usage?: RawUsage;
    content?: string | Array<{ type?: string; text?: string; name?: string; id?: string; tool_use_id?: string; is_error?: boolean; content?: unknown; input?: { skill?: unknown } }>;
    diagnostics?: RawDiagnostics;
  };
}

export function emptyLatencyPart(): LatencyPart {
  return { thinkingMs: 0, thinkingBlocks: 0, toolInputStreamMs: 0, toolInputStreams: 0, toolExecMs: 0, toolExecWallMs: 0, toolExecCount: 0, toolExecIgnored: 0, toolExecByTool: {} };
}

export function emptyLatency(): LatencyMeta {
  return { main: emptyLatencyPart(), subagent: emptyLatencyPart() };
}

// Total length covered by a set of [start, end] intervals, overlaps counted once.
export function unionMs(intervals: Array<[number, number]>): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0, curStart = -Infinity, curEnd = -Infinity;
  for (const [s, e] of sorted) {
    if (s > curEnd) { if (curEnd > curStart) total += curEnd - curStart; curStart = s; curEnd = e; }
    else if (e > curEnd) curEnd = e;
  }
  if (curEnd > curStart) total += curEnd - curStart;
  return total;
}

// Timeline bounds: text is truncated and the list capped so session meta stays small.
/** Keep a URL only if it parses as https: (artifact URLs come from tool output and could be crafted). */
export function httpsOnly(u: string | undefined): string | undefined {
  if (!u) return undefined;
  try { return new URL(u).protocol === "https:" ? u : undefined; } catch { return undefined; }
}

export const TIMELINE_TEXT_MAX = 200;
export const TIMELINE_RECAP_MAX = 800;
export const TIMELINE_MAX_PROMPTS = 2000;
export const TIMELINE_MAX_OTHER = 1000;

function clip(t: string, max: number): string {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "\u2026" : s;
}

// Tool-result gaps beyond this are session breaks / resumed sessions, not execution time.
export const MAX_TOOL_EXEC_MS = 30 * 60 * 1000;


export const MAX_INSTRUCTION_LOADS = 200;
export const MAX_PERMISSION_TIMELINE = 200;
export const MAX_ARTIFACTS = 100;
export const MAX_ARTIFACT_PROMPTS = 50;

const ARTIFACT_TOOL_ACTIONS: Record<string, string> = {
  "mcp__claude-artifacts__publish_version": "publish",
  "mcp__claude-artifacts__publish_files": "publish", "mcp__claude-artifacts__edit_version": "edit",
  "mcp__claude-artifacts__create_from_type": "create", "mcp__claude-artifacts__upload_asset": "upload",
  "mcp__claude-artifacts__copy_file": "copy", "mcp__claude-artifacts__copy_asset": "copy",
  "mcp__claude-artifacts__delete_artifact": "delete",
};
const VERSIONING_ACTIONS = new Set(["publish", "edit", "create"]);
const ARTIFACT_URL_ID = /\/artifact\/([A-Za-z0-9_-]+)/;

/** Fold `b` into `a` (same artifact): sum counts, widen the time range, union prompts, keep first title/url. */
export function foldArtifact(a: ArtifactMeta, b: ArtifactMeta): void {
  if (b.firstTs && (!a.firstTs || b.firstTs < a.firstTs)) a.firstTs = b.firstTs;
  if (b.lastTs > a.lastTs) a.lastTs = b.lastTs;
  a.versions += b.versions;
  for (const [k, v] of Object.entries(b.actions)) a.actions[k] = (a.actions[k] ?? 0) + v;
  for (const p of b.promptIds) {
    if (a.promptIds.includes(p)) continue;
    if (a.promptIds.length < MAX_ARTIFACT_PROMPTS) a.promptIds.push(p); else a.promptsTruncated = true;
  }
  if (b.promptsTruncated) a.promptsTruncated = true;
  a.title = a.title ?? b.title;
  a.url = a.url ?? b.url;
  // Prefer the UUID slug over a short URL id once known.
  if (!/^[0-9a-f]{8}-/.test(a.slug) && /^[0-9a-f]{8}-/.test(b.slug)) a.slug = b.slug;
}

/** Merge artifact lists, matching entries by slug or by URL (a UUID-slug entry and a short-id entry share the URL). */
export function mergeArtifactLists(...lists: Array<ArtifactMeta[] | undefined>): ArtifactMeta[] {
  const out: ArtifactMeta[] = [];
  for (const list of lists) {
    for (const x of list ?? []) {
      const hit = out.find((o) => o.slug === x.slug || (!!o.url && o.url === x.url));
      if (hit) { foldArtifact(hit, { ...x, actions: { ...x.actions }, promptIds: [...x.promptIds] }); continue; }
      if (out.length < MAX_ARTIFACTS) out.push({ ...x, actions: { ...x.actions }, promptIds: [...x.promptIds] });
    }
  }
  return out.sort((a, b) => a.firstTs.localeCompare(b.firstTs));
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (c && typeof c.text === "string" ? c.text : "")).join(" ");
  return "";
}

/** Classify an instruction file by its path (basename / rules directory). */
export function instructionKind(path: string): InstructionLoad["kind"] {
  const base = path.split(/[\\/]/).pop() ?? "";
  if (base === "CLAUDE.md") return "CLAUDE.md";
  if (base === "CLAUDE.local.md") return "CLAUDE.local.md";
  if (base === "MEMORY.md" || /[\\/]memory[\\/]/.test(path)) return "memory";
  if (/[\\/]rules[\\/]/.test(path)) return "rules";
  return "other";
}

function instructionScope(type: string | undefined, path: string, cwd: string | undefined, nested: boolean): InstructionLoad["scope"] {
  if (nested) return "nested";
  switch (type) {
    case "AutoMem": case "TeamMem": return "memory";
    case "User": return "user";
    case "Local": return "local";
    case "Managed": return "managed";
    case "Project": {
      if (!cwd) return "project";
      const dir = path.replace(/[\\/][^\\/]*$/, "");
      return dir === cwd || dir.startsWith(cwd + "/") || dir.startsWith(cwd + "\\") ? "project" : "ancestor";
    }
    default: return "other";
  }
}

/** Add a load, deduping on (path, trigger, thread): repeats bump `count` and keep the largest size. */
export function addInstructionLoad(list: InstructionLoad[], load: Omit<InstructionLoad, "tokens" | "count">): void {
  const hit = list.find((l) => l.path === load.path && l.trigger === load.trigger && l.isSubagent === load.isSubagent);
  const tokens = Math.round(load.chars / CHARS_PER_TOKEN);
  if (hit) {
    hit.count++;
    if (load.chars > hit.chars) { hit.chars = load.chars; hit.tokens = tokens; }
    return;
  }
  if (list.length >= MAX_INSTRUCTION_LOADS) return;
  list.push({ ...load, tokens, count: 1 });
}


const sumLen = (a: unknown): number => Array.isArray(a) ? a.reduce((n: number, x) => n + (typeof x === "string" ? x.length : 0), 0) : 0;

/** Plugin id from hookKinds tokens like "OfficialPluginHookText superpowers@claude-plugins-official". */
export function hookPlugin(kinds: unknown): string {
  if (Array.isArray(kinds)) for (const k of kinds) for (const tok of String(k).split(/\s+/)) if (tok.includes("@")) return tok;
  return Array.isArray(kinds) && kinds.some((k) => /Plugin/i.test(String(k))) ? "(unnamed plugin hook)" : "(settings hook)";
}

/** Context-injection records (sizes only) for one attachment; empty for other attachment types. */
export function contextInjectionsOf(a: NonNullable<RawLine["attachment"]>, ts: string, agentId: string | null): InjectionOccurrence[] {
  const sec = Math.floor(Date.parse(ts) / 1000);
  const mk = (kind: ContextInjectionKind, name: string, event: string, chars: number): InjectionOccurrence[] =>
    chars > 0 && Number.isFinite(sec) ? [{ tsSec: sec, kind, name, event, chars, agentId }] : [];
  switch (a.type) {
    case "hook_additional_context":
      return mk("hook", hookPlugin(a.hookKinds), a.hookEvent ?? a.hookName ?? "", sumLen(a.content));
    case "deferred_tools_delta": {
      const defs = Array.isArray(a.surfacedDefinitions) ? a.surfacedDefinitions : [];
      let dchars = 0;
      for (const d of defs) { try { dchars += JSON.stringify((d as { definition?: unknown })?.definition ?? d).length; } catch { /* ignore */ } }
      return [...mk("tools", "deferred tools", "", sumLen(a.addedLines)), ...mk("tools", "surfaced tool schemas", "", dchars)];
    }
    case "mcp_instructions_delta": {
      const names = a.addedNames ?? [], blocks = a.addedBlocks ?? [];
      return blocks.flatMap((b, i) => mk("mcp", names[i] ?? "(unknown server)", "", typeof b === "string" ? b.length : 0));
    }
    case "agent_listing_delta":
      return mk("agents", "agent listing", "", sumLen(a.addedLines));
    default:
      return [];
  }
}

export function emptyMeta(): SessionMeta {
  return {
    aiTitle: null, entrypoint: null, gitBranch: null, permissionMode: null, permissionTimeline: [], commandPermissionEvents: 0, version: null,
    mcpTools: [], mcpToolCalls: {}, compactEvents: [], limitHitCount: 0,
    hookInvocations: 0, hookErrors: 0, hookDurationMs: 0, queuedMessages: 0,
    queuedSystemMessages: 0, queueAbsorbedMidTurn: 0, permissionDecisions: {}, bashTimeouts: 0, bashLargeOutputs: 0,
    apiErrorCount: 0, turnDurationsMs: [], toolCalls: {}, toolErrors: {}, permissionDenials: {},
    reportedCost: null,
    thinkingDrops: [],
    latency: emptyLatency(),
    timeline: [],
    skills: emptySkills(),
    instructionLoads: [],
    artifacts: [],
    backgroundTasks: [],
    scheduledFires: [],
    scheduledFireCount: 0,
    cronTasks: [],
    fileChurn: [],
    apiRequests: emptyApiRequests(),
    contextInjections: [],
    humanEdits: [],
  };
}

export function emptySkills(): SkillMeta {
  return { invocations: [], listing: { events: 0, initialEvents: 0, chars: 0, maxChars: 0, maxSkillCount: 0, names: [] } };
}

// Skills bundled with Claude Code itself (no plugin prefix, not user-authored).
const BUILTIN_SKILLS = new Set([
  "claude-api", "code-review", "simplify", "init", "security-review", "loop", "schedule", "update-config",
  "keybindings-help", "fewer-permission-prompts", "run", "plugin-authoring", "eval-builder", "computer-use",
  "claude-in-chrome", "ship-local", "ship", "steward", "claude-approvals",
]);

/** Plugin owning a skill: the prefix of "plugin:skill", else "builtin" for bundled skills, else "user". */
export function skillPlugin(skill: string): string {
  const i = skill.indexOf(":");
  if (i > 0) return skill.slice(0, i);
  return BUILTIN_SKILLS.has(skill) ? "builtin" : "user";
}

function effortOf(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

// Attachment types Claude Code emits for hook lifecycle events.
function normaliseOrigin(v: unknown): string | null {
  const raw = typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { kind?: unknown }).kind === "string" ? (v as { kind: string }).kind : null;
  return raw ? raw.trim().replace(/-/g, "_") || null : null;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function toReportedCost(r: RawLine): ReportedCost {
  const byModel: ReportedCost["byModel"] = {};
  for (const [model, u] of Object.entries(r.modelUsage ?? {})) {
    if (!u || typeof u !== "object") continue;
    byModel[model] = {
      costUsd: num(u.costUSD),
      inputTokens: num(u.inputTokens),
      outputTokens: num(u.outputTokens),
      cacheReadTokens: num(u.cacheReadInputTokens),
      cacheWriteTokens: num(u.cacheCreationInputTokens),
    };
  }
  return {
    costUsd: num(r.totalCostUSD),
    apiDurationMs: num(r.totalAPIDuration),
    toolDurationMs: num(r.totalToolDuration),
    wallDurationMs: num(r.totalDuration),
    linesAdded: num(r.totalLinesAdded),
    linesRemoved: num(r.totalLinesRemoved),
    segments: 1,
    coveredThrough: null,
    windows: [],
    unknownModelCost: r.hasUnknownModelCost === true,
    byModel,
  };
}

/** cost-state `startTime` (epoch ms of process start) as ISO, comparable with record timestamps. */
function startTimeIso(v: unknown): string | null {
  const ms = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const HOOK_ATTACHMENT_TYPES = new Set(["hook_success", "hook_non_blocking_error", "async_hook_response"]);

export async function parseFile(entry: ScanEntry): Promise<{ turns: TurnRecord[]; meta: SessionMeta; artifactTexts: ArtifactTextRow[] }> {
  const turns: TurnRecord[] = [];
  const seenUuids = new Set<string>();
  // One API response spans several JSONL lines sharing message.id; keep one turn per id.
  const turnByMessageId = new Map<string, TurnRecord>();
  // API requestId -> deduped turn, used to join thinking_drop events to the response that paid for the rebuild.
  const turnByRequestId = new Map<string, TurnRecord>();
  const dropRequestIds: Array<string | null> = [];
  const toolNameById = new Map<string, string>();
  const toolTsById = new Map<string, number>();
  const meta = emptyMeta();
  // Latency accrues to the main or subagent bucket depending on which file this is.
  const lat = entry.isSubagent ? meta.latency!.subagent : meta.latency!.main;
  const toolExecIntervals: Array<[number, number]> = [];
  const mcpToolSet = new Set<string>();
  const skills = meta.skills!;
  const instructionLoads = meta.instructionLoads!;
  const ctxInjections: InjectionOccurrence[] = [];
  const humanEdits = new Map<string, HumanEditEntry>();
  // Same-thread (this file) Bash activity, scan-only: basename/path token -> last Bash ts, and the last Bash ts overall. Command text is never kept.
  const bashByToken = new Map<string, number>();
  let lastBashMs = -Infinity;
  // Last time Claude read or edited a path (abs path -> ms).
  const claudeTouchMs = new Map<string, number>();
  const skillNamesListed = new Set<string>();
  const bgTasks = new Map<string, BackgroundTaskMeta>();
  const fires: ScheduledFireMeta[] = [];
  let fireCount = 0;
  const cronTasks = new Map<string, CronTaskMeta>();
  const attachmentSkillSeen = new Set<string>();
  // Latest compact boundary whose post-compaction window (until the next assistant line) is still open.
  let openCompact: CompactEvent | null = null;
  const skillToolIds = new Set<string>();
  const artifactEntries: ArtifactMeta[] = [];
  const artifactPending = new Map<string, { action: string; slug?: string; title?: string; url?: string; ts: string; promptId: string | null; texts: ArtifactTextPiece[]; diskFiles: Array<{ as: string; path: string }> }>();
  const diskCandidates: Array<{ slug: string; url?: string; version?: string; ts: string; promptId: string | null; as: string; path: string }> = [];
  const artifactTexts: ArtifactTextRow[] = [];
  const artifactTitles = new Map<string, string>();
  const addArtifact = (slug: string, action: string, ts: string, promptId: string | null, extra: { title?: string; url?: string }) => {
    artifactEntries.push({
      slug, title: extra.title, url: httpsOnly(extra.url), firstTs: ts, lastTs: ts,
      versions: VERSIONING_ACTIONS.has(action) ? 1 : 0, actions: { [action]: 1 }, promptIds: promptId ? [promptId] : [],
    });
  };
  let lastPromptId: string | null = null;
  let curCwd: string | undefined;
  // First cwd seen: churn paths are keyed absolute while parsing and relativised against this on emit.
  let firstCwd: string | undefined;
  const originByPrompt = new Map<string, string>();
  const toolUseByMsg = new Map<string, number>();
  // cost-state is cumulative within one process; keep the latest record per startTime.
  const costBySegment = new Map<string, ReportedCost>();
  let lastSeenTimestamp: string | null = null;
  // Process detection for cost-state windows: Claude Code's version changes only across a restart, so the
  // first line of a new version marks a new process. A resumed process can restore the last flushed
  // cost-state (same startTime) and add only its own usage; a process that exits without flushing is lost.
  let curVersion: string | null = null;
  let procStart: string | null = null;
  const timeline: TimelineEvent[] = [];
  const seenPrompts = new Set<string>();
  let promptEvents = 0, otherEvents = 0;
  const lastTitle: Record<string, string> = {};
  const pushOther = (ev: TimelineEvent) => { if (otherEvents++ < TIMELINE_MAX_OTHER) timeline.push(ev); };

  // File churn: committed on a successful tool_result so failed edits do not count. Only hashes of edit text are kept.
  const hash = (v: unknown) => createHash("sha1").update(typeof v === "string" ? v : "").digest("hex").slice(0, 12);
  const churn = new Map<string, FileChurnEntry>();
  const churnHist = new Map<string, { pairs: Array<[string, string]>; writes: string[] }>();
  const snapVersions = new Map<string, Set<number>>();
  const pendingEdits = new Map<string, { path: string; pairs: Array<[string, string]>; write?: string; promptId: string | null }>();
  const churnOf = (p: string) => { let e = churn.get(p); if (!e) { e = emptyChurn(p); churn.set(p, e); } return e; };
  // API requests: the next new response in this file is compared with the model the latest request asked for.
  const apiReq = meta.apiRequests!;
  const shapeInfo = new Map<string, { tools: number; toolChars: number; sysChars: number }>();
  const seenShapes = new Set<string>();
  let pendingReqModel: string | null = null;

  const rl = createInterface({
    input: createReadStream(entry.filePath, { encoding: "utf-8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!line.trim()) continue;
    let parsed: RawLine;
    try {
      parsed = JSON.parse(line) as RawLine;
    } catch {
      continue;
    }

    if (typeof parsed.cwd === "string" && parsed.cwd) { curCwd = parsed.cwd; firstCwd ??= curCwd; }
    if (parsed.type === "file-history-snapshot") {
      const tfb = (parsed as unknown as { snapshot?: { trackedFileBackups?: Record<string, { backupFileName?: unknown; version?: unknown }> } }).snapshot?.trackedFileBackups;
      if (tfb && typeof tfb === "object") {
        for (const [p, b] of Object.entries(tfb)) {
          if (!b || typeof b.backupFileName !== "string" || typeof b.version !== "number") continue;
          const key = absPath(p, curCwd);
          let set = snapVersions.get(key);
          if (!set) { if (snapVersions.size >= 5000) continue; set = new Set(); snapVersions.set(key, set); }
          set.add(b.version);
        }
      }
      continue;
    }
    if (parsed.type === "api-request-shape") {
      const r = parsed as unknown as { shapeHash?: unknown; shape?: { system?: Array<{ text?: unknown }>; tools?: Array<{ description?: unknown; input_schema?: unknown }> } };
      if (typeof r.shapeHash === "string" && r.shape) {
        const tools = Array.isArray(r.shape.tools) ? r.shape.tools : [];
        const sys = Array.isArray(r.shape.system) ? r.shape.system : [];
        shapeInfo.set(r.shapeHash, {
          tools: tools.length,
          toolChars: tools.reduce((a, t) => a + (typeof t?.description === "string" ? t.description.length : 0) + (t?.input_schema ? JSON.stringify(t.input_schema).length : 0), 0),
          sysChars: sys.reduce((a, b) => a + (typeof b?.text === "string" ? b.text.length : 0), 0),
        });
      }
      continue;
    }
    if (parsed.type === "api-request-route") {
      const r = parsed as unknown as { provider?: unknown; credential?: unknown };
      apiReq.routeCount++;
      bump(apiReq.routes, `${typeof r.provider === "string" ? r.provider : "unknown"}/${typeof r.credential === "string" ? r.credential : "unknown"}`);
      continue;
    }
    if (parsed.type === "api-request") {
      const r = parsed as unknown as { querySource?: unknown; shapeHash?: unknown; params?: { model?: unknown; betas?: unknown; max_tokens?: unknown; thinking?: { type?: unknown }; context_management?: { edits?: unknown }; output_config?: { effort?: unknown } } };
      const pr = r.params ?? {};
      apiReq.count++;
      const model = typeof pr.model === "string" ? pr.model : "unknown";
      bump(apiReq.byModel, model);
      pendingReqModel = typeof pr.model === "string" ? pr.model : null;
      bump(apiReq.byQuerySource, typeof r.querySource === "string" ? r.querySource : "unknown");
      if (typeof pr.output_config?.effort === "string") bump(apiReq.byEffort, pr.output_config.effort);
      if (typeof pr.thinking?.type === "string") bump(apiReq.byThinking, pr.thinking.type);
      if (Array.isArray(pr.betas)) for (const b of pr.betas) if (typeof b === "string") bump(apiReq.byBeta, b);
      if (Array.isArray(pr.context_management?.edits) && pr.context_management!.edits.length > 0) apiReq.withContextEdits++;
      if (typeof pr.max_tokens === "number") { apiReq.maxTokensSum += pr.max_tokens; apiReq.maxTokensMax = Math.max(apiReq.maxTokensMax, pr.max_tokens); }
      const sh = typeof r.shapeHash === "string" ? shapeInfo.get(r.shapeHash) : undefined;
      if (sh) {
        apiReq.shapedRequests++;
        apiReq.toolCountSum += sh.tools; apiReq.toolCountMax = Math.max(apiReq.toolCountMax, sh.tools);
        apiReq.toolCharsSum += sh.toolChars; apiReq.toolCharsMax = Math.max(apiReq.toolCharsMax, sh.toolChars);
        apiReq.systemCharsSum += sh.sysChars; apiReq.systemCharsMax = Math.max(apiReq.systemCharsMax, sh.sysChars);
        if (!seenShapes.has(r.shapeHash as string)) { seenShapes.add(r.shapeHash as string); apiReq.distinctShapes++; }
      }
      continue;
    }

    if (parsed.type === "frame-link") {
      const fl = parsed as unknown as { frameUrl?: unknown; title?: unknown };
      if (typeof fl.frameUrl === "string") {
        const id = ARTIFACT_URL_ID.exec(fl.frameUrl)?.[1];
        if (id) addArtifact(id, "frame", parsed.timestamp ?? lastSeenTimestamp ?? "", null, { url: fl.frameUrl, title: typeof fl.title === "string" ? fl.title : undefined });
      }
    } else if (parsed.type === "artifact-comment-monitor") {
      const arts = (parsed as unknown as { artifacts?: Record<string, { title?: unknown }> }).artifacts;
      if (arts && typeof arts === "object") for (const [slug, v] of Object.entries(arts)) if (typeof v?.title === "string") artifactTitles.set(slug, v.title);
    }

    // Session-level metadata
    if (parsed.type === "ai-title" && parsed.aiTitle && !meta.aiTitle) {
      meta.aiTitle = parsed.aiTitle;
    }
    for (const [type, field, kind] of [["ai-title", "aiTitle", "title"], ["custom-title", "customTitle", "custom_title"], ["agent-name", "agentName", "agent_name"]] as const) {
      const v = parsed.type === type ? parsed[field] : undefined;
      if (typeof v === "string" && v.trim() && lastTitle[kind] !== v) {
        lastTitle[kind] = v;
        pushOther({ ts: parsed.timestamp ?? lastSeenTimestamp ?? "", kind, text: clip(v, TIMELINE_TEXT_MAX) });
      }
    }
    if (parsed.type === "system" && parsed.subtype === "away_summary" && typeof parsed.content === "string" && parsed.content.trim()) {
      pushOther({ ts: parsed.timestamp ?? lastSeenTimestamp ?? "", kind: "recap", text: clip(parsed.content, TIMELINE_RECAP_MAX) });
    }
    if (parsed.entrypoint && !meta.entrypoint) {
      meta.entrypoint = parsed.entrypoint;
    }
    if (parsed.gitBranch && !meta.gitBranch) {
      meta.gitBranch = parsed.gitBranch;
    }
    if (parsed.permissionMode && !meta.permissionMode) {
      meta.permissionMode = parsed.permissionMode;
    }
    // Permission-mode timeline: `permission-mode` records, per-user-line mode, and auto_mode attachments.
    {
      const tl = meta.permissionTimeline!;
      const pmSource = parsed.type === "permission-mode" ? "permission-mode" : parsed.type === "user" ? "user"
        : parsed.type === "attachment" && parsed.attachment?.type === "auto_mode" ? "auto_mode" : null;
      const pmMode = pmSource === "auto_mode" ? "auto" : pmSource ? parsed.permissionMode : undefined;
      if (!entry.isSubagent && pmSource && typeof pmMode === "string" && pmMode && tl.length < MAX_PERMISSION_TIMELINE && tl[tl.length - 1]?.mode !== pmMode) {
        tl.push({ ts: parsed.timestamp ?? lastSeenTimestamp ?? "", mode: pmMode, source: pmSource });
      }
      if (parsed.type === "attachment" && parsed.attachment?.type === "command_permissions") meta.commandPermissionEvents!++;
    }
    if (parsed.version && !meta.version) {
      meta.version = parsed.version;
    }
    if (parsed.type === "attachment" && parsed.attachment?.type === "deferred_tools_delta") {
      for (const tool of parsed.attachment.addedNames ?? []) {
        if (tool.startsWith("mcp__")) mcpToolSet.add(tool);
      }
    }

    // Instruction files Claude Code injected: initial/compaction `instructions` lists and on-demand `nested_memory`.
    if (parsed.type === "attachment" && parsed.attachment) {
      const a = parsed.attachment;
      const ts = parsed.timestamp ?? lastSeenTimestamp ?? "";
      if (a.type === "instructions" && Array.isArray(a.files)) {
        const trigger = a.reason === "compaction" ? "compaction" : a.reason === "session_start" ? "session_start" : "initial";
        for (const f of a.files) {
          if (typeof f?.path !== "string" || !f.path) continue;
          addInstructionLoad(instructionLoads, {
            ts, path: f.path, kind: instructionKind(f.path), scope: instructionScope(f.type, f.path, parsed.cwd, false),
            chars: typeof f.content === "string" ? f.content.length : 0, trigger, isSubagent: !!entry.isSubagent,
          });
        }
      } else if (a.type === "nested_memory" && typeof a.path === "string" && a.path) {
        const c = a.content;
        const chars = typeof c === "string" ? c.length : typeof c?.content === "string" ? c.content.length : 0;
        addInstructionLoad(instructionLoads, {
          ts, path: a.path, kind: instructionKind(a.path), scope: "nested", chars, trigger: "nested", isSubagent: !!entry.isSubagent,
        });
      }
    }

    // Injected context besides the prompt: sizes only, never the text.
    if (parsed.type === "attachment" && parsed.attachment) {
      const ts = parsed.timestamp ?? lastSeenTimestamp ?? "";
      for (const inj of contextInjectionsOf(parsed.attachment, ts, entry.isSubagent ? entry.agentId ?? "subagent" : null)) ctxInjections.push(inj);
    }

    // Files the user edited outside Claude (path + time only; the snippet is never kept).
    if (parsed.type === "attachment" && parsed.attachment?.type === "edited_text_file" && typeof parsed.attachment.filename === "string" && parsed.attachment.filename) {
      const ts = parsed.timestamp ?? lastSeenTimestamp ?? "";
      const path = absPath(parsed.attachment.filename, parsed.cwd);
      const tsMs = Date.parse(ts);
      const touch = claudeTouchMs.get(path) ?? -Infinity;
      const viaToken = tokenKeys(path).some((k) => { const b = bashByToken.get(k); return b !== undefined && b >= touch; });
      const viaRecent = Number.isFinite(tsMs) && lastBashMs <= tsMs && tsMs - lastBashMs <= SHELL_FALLBACK_MS;
      const shell = viaToken || viaRecent;
      const h = humanEdits.get(path);
      if (h) {
        h.count++; if (shell) h.shellCount++; else h.outsideCount++;
        if (ts > h.lastTs) h.lastTs = ts; if (ts && (!h.firstTs || ts < h.firstTs)) h.firstTs = ts;
        if (!shell && ts && (!h.firstOutsideTs || ts < h.firstOutsideTs)) h.firstOutsideTs = ts;
      } else if (humanEdits.size < 2000) humanEdits.set(path, { path, count: 1, shellCount: shell ? 1 : 0, outsideCount: shell ? 0 : 1, firstTs: ts, lastTs: ts, firstOutsideTs: shell ? "" : ts });
    }

    // Background tasks (task_status attachments) and scheduled/cron fires.
    if (parsed.type === "attachment" && parsed.attachment?.type === "task_status") {
      recordTaskStatus(bgTasks, parsed.attachment as unknown as Record<string, unknown>, parsed.timestamp ?? lastSeenTimestamp ?? "");
    } else if (parsed.type === "attachment" && parsed.attachment?.type === "session_cron_carry") {
      recordCronCarry(cronTasks, parsed.attachment as unknown as Record<string, unknown>);
    } else if (parsed.type === "system" && parsed.subtype === "scheduled_task_fire") {
      fireCount++;
      recordScheduledFire(fires, parsed as unknown as Record<string, unknown>, parsed.timestamp ?? lastSeenTimestamp ?? "");
    }

    // invoked_skills is a cumulative snapshot re-sent after compaction/resume: keep the first sighting per skill per file.
    if (parsed.type === "attachment" && parsed.attachment?.type === "invoked_skills" && Array.isArray(parsed.attachment.skills)) {
      for (const sk of parsed.attachment.skills) {
        if (typeof sk?.name !== "string" || !sk.name || attachmentSkillSeen.has(sk.name)) continue;
        attachmentSkillSeen.add(sk.name);
        skills.invocations.push({ ts: parsed.timestamp ?? lastSeenTimestamp ?? "", skill: sk.name, plugin: skillPlugin(sk.name), promptId: lastPromptId, source: "attachment" });
      }
    }
    if (parsed.type === "attachment" && parsed.attachment?.type === "skill_listing") {
      const a = parsed.attachment, l = skills.listing;
      const chars = typeof a.content === "string" ? a.content.length : 0;
      l.events++; if (a.isInitial) l.initialEvents++;
      l.chars += chars; l.maxChars = Math.max(l.maxChars, chars);
      const names = Array.isArray(a.names) ? a.names.filter((n) => typeof n === "string") : [];
      l.maxSkillCount = Math.max(l.maxSkillCount, typeof a.skillCount === "number" ? a.skillCount : names.length);
      for (const n of names) skillNamesListed.add(n);
      // Also a context injection into this thread (main or the subagent whose file this is), so the tax prices it per thread.
      const sec = Math.floor(Date.parse(parsed.timestamp ?? lastSeenTimestamp ?? "") / 1000);
      if (chars > 0 && Number.isFinite(sec)) ctxInjections.push({ tsSec: sec, kind: "skills", name: "skill listing", event: "", agentId: entry.isSubagent ? entry.agentId ?? "subagent" : null, chars });
    }

    if (parsed.type === "attachment" && parsed.attachment?.type === "thinking_drop") {
      const a = parsed.attachment;
      const rawKinds = a.clientChange?.kinds;
      const kindList = Array.isArray(rawKinds) ? rawKinds : typeof rawKinds === "string" ? rawKinds.split(",") : [];
      const changeKinds = kindList.map((k) => String(k).trim()).filter((k) => k && k !== "none");
      const nd = a.newlyDropped;
      meta.thinkingDrops!.push({
        timestamp: parsed.timestamp ?? lastSeenTimestamp ?? "",
        model: a.model ?? "unknown",
        querySource: a.querySource ?? null,
        reason: nd?.reason ?? null,
        reasonCounts: nd?.reasonCounts ?? {},
        blocksDropped: nd?.blockCount ?? 0,
        turnsDropped: nd?.turnCount ?? 0,
        blocksSent: a.thinkingBlocksSent ?? 0,
        changeKinds,
        turnUuid: null, cacheWriteTokens: 0, cacheReadTokens: 0, cacheWriteCost: 0, estWasteCost: 0, cacheMissReason: null,
      });
      dropRequestIds.push(a.requestId ?? null);
    }

    // Latest timestamp of any record so far: cost-state lines carry none, so this dates the flush.
    if (typeof parsed.timestamp === "string" && (!lastSeenTimestamp || parsed.timestamp > lastSeenTimestamp)) lastSeenTimestamp = parsed.timestamp;
    if (typeof parsed.version === "string" && parsed.version !== curVersion) {
      if (curVersion !== null && typeof parsed.timestamp === "string") procStart = parsed.timestamp;
      curVersion = parsed.version;
    }
    if (parsed.type === "cost-state") {
      const key = String(parsed.startTime ?? "unknown");
      const prev = costBySegment.get(key);
      const rc = toReportedCost(parsed);
      rc.coveredThrough = lastSeenTimestamp;
      if (!prev) {
        rc.windows = [{ start: startTimeIso(parsed.startTime), coveredThrough: lastSeenTimestamp }];
      } else {
        // Same startTime again: either the same process flushing later, or a resumed process that restored
        // the previous flush. The new record covers turns from the previous flush, or from this process's
        // start if it began later — turns of a process in between that never flushed are unreported.
        const prevEnd = prev.coveredThrough;
        const start = procStart && (!prevEnd || procStart > prevEnd) ? procStart : prevEnd;
        const last = prev.windows[prev.windows.length - 1];
        rc.windows = last && start === last.coveredThrough
          ? [...prev.windows.slice(0, -1), { start: last.start, coveredThrough: lastSeenTimestamp }]
          : [...prev.windows, { start, coveredThrough: lastSeenTimestamp }];
      }
      costBySegment.set(key, rc);
      continue;
    }

    // Hook telemetry — count invocations, failures, and total wall-clock added.
    if (parsed.type === "attachment" && parsed.attachment && HOOK_ATTACHMENT_TYPES.has(parsed.attachment.type ?? "") && parsed.attachment.hookEvent !== "Stop") {
      meta.hookInvocations++;
      meta.hookDurationMs += parsed.attachment.durationMs ?? 0;
      if (parsed.attachment.type === "hook_non_blocking_error" || (parsed.attachment.exitCode ?? 0) !== 0) {
        meta.hookErrors++;
      }
    }

    // Queue operations — user enqueued a message while Claude was working.
    if (parsed.type === "queue-operation") {
      if (parsed.operation === "enqueue") {
        const c = typeof parsed.content === "string" ? parsed.content.trim() : "";
        if (c.startsWith("<task-notification") || c.startsWith("<agent-message")) meta.queuedSystemMessages++;
        else meta.queuedMessages++;
      } else if (parsed.operation === "remove" && parsed.reason === "absorbed_mid_turn") {
        meta.queueAbsorbedMidTurn++;
      }
    }
    if (parsed.type === "system" && parsed.subtype === "compact_boundary" && parsed.compactMetadata) {
      const ev: CompactEvent = {
        timestamp: parsed.timestamp ?? "",
        trigger: parsed.compactMetadata.trigger ?? "auto",
        preTokens: parsed.compactMetadata.preTokens ?? 0,
        postTokens: parsed.compactMetadata.postTokens ?? 0,
        durationMs: parsed.compactMetadata.durationMs ?? 0,
        isSubagent: !!entry.isSubagent, agentId: entry.agentId ?? null,
        idle: false, reattachedFiles: 0, reattachedChars: 0, reattachedTokens: 0, reattachedRefs: 0,
      };
      meta.compactEvents.push(ev);
      openCompact = ev;
    } else if (openCompact) {
      // Post-compaction window: until the first assistant line or user prompt, collect re-attached files and the idle notice.
      // Window ends at the first assistant line or the user's next real prompt (later @-mention attachments are not re-attachments).
      const wc = parsed.message?.content;
      const userPrompt = parsed.type === "user" && !parsed.isMeta && !parsed.isCompactSummary && !(Array.isArray(wc) && wc.some((b) => b.type === "tool_result"));
      if (parsed.type === "assistant" || userPrompt) openCompact = null;
      else if (parsed.type === "attachment" && parsed.attachment?.type === "file") {
        const c = parsed.attachment.content;
        const text = typeof c === "object" && c ? c.file?.content ?? c.content : undefined;
        const chars = typeof text === "string" ? text.length : 0;
        openCompact.reattachedFiles = (openCompact.reattachedFiles ?? 0) + 1;
        openCompact.reattachedChars = (openCompact.reattachedChars ?? 0) + chars;
        openCompact.reattachedTokens = Math.round(openCompact.reattachedChars / CHARS_PER_TOKEN);
      } else if (parsed.type === "attachment" && parsed.attachment?.type === "compact_file_reference") {
        openCompact.reattachedRefs = (openCompact.reattachedRefs ?? 0) + 1;
      } else if (parsed.type === "system" && parsed.subtype === "informational" && typeof parsed.content === "string" && parsed.content.startsWith("Compacted while idle")) {
        openCompact.idle = true;
      }
    }

    // Stop-hook summaries (counted here; Stop hook attachments are skipped above).
    if (parsed.type === "system" && parsed.subtype === "stop_hook_summary") {
      meta.hookInvocations += parsed.hookCount ?? 0;
      meta.hookErrors += Array.isArray(parsed.hookErrors) ? parsed.hookErrors.length : 0;
    }
    if (parsed.type === "system" && parsed.subtype === "turn_duration" && typeof parsed.durationMs === "number") {
      meta.turnDurationsMs.push(parsed.durationMs);
    }

    // User lines: tool errors and permission denials
    if (parsed.type === "user") {
      if (typeof parsed.toolDenialKind === "string") {
        meta.permissionDenials[parsed.toolDenialKind] = (meta.permissionDenials[parsed.toolDenialKind] ?? 0) + 1;
      }
      const content = parsed.message?.content;
      const isToolResult = Array.isArray(content) && content.some((b) => b.type === "tool_result");
      if (typeof parsed.promptId === "string" && parsed.promptId) {
        lastPromptId = parsed.promptId;
        if (!isToolResult && !parsed.isMeta && !entry.isSubagent && !seenPrompts.has(parsed.promptId)) {
          seenPrompts.add(parsed.promptId);
          const text = typeof content === "string" ? content
            : Array.isArray(content) ? content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join(" ") : "";
          if (promptEvents++ < TIMELINE_MAX_PROMPTS) {
            timeline.push({
              ts: parsed.timestamp ?? lastSeenTimestamp ?? "", kind: "prompt", promptId: parsed.promptId,
              origin: normaliseOrigin(parsed.turnOrigin) ?? normaliseOrigin(parsed.origin) ?? undefined,
              text: clip(text, TIMELINE_TEXT_MAX),
            });
          }
        }
        if (!isToolResult && !originByPrompt.has(parsed.promptId)) {
          const o = normaliseOrigin(parsed.turnOrigin) ?? normaliseOrigin(parsed.origin);
          if (o) originByPrompt.set(parsed.promptId, o);
        }
      }
      const pd = parsed.permissionDecision;
      if (pd && typeof pd === "object" && pd.decision) {
        const key = `${pd.decision}/${pd.source ?? "unknown"}`;
        meta.permissionDecisions[key] = (meta.permissionDecisions[key] ?? 0) + 1;
      }
      const tur = parsed.toolUseResult;
      if (tur && typeof tur === "object" && "stdout" in tur) {
        const r = tur as { timedOutAfterMs?: unknown; persistedOutputPath?: unknown };
        if (r.timedOutAfterMs) meta.bashTimeouts++;
        if (r.persistedOutputPath) meta.bashLargeOutputs++;
      }
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === "tool_result" && block.tool_use_id && artifactPending.has(block.tool_use_id)) {
            const p = artifactPending.get(block.tool_use_id)!;
            artifactPending.delete(block.tool_use_id);
            if (block.is_error !== true) {
              const text = toolResultText(block.content);
              const resSlug = /"slug"\s*:\s*"([0-9a-f-]{36})"/.exec(text)?.[1];
              const resUrl = /"url"\s*:\s*"(https:[^"]*\/artifact\/[^"]+)"/.exec(text)?.[1];
              const slug = resSlug ?? p.slug;
              if (slug) {
                addArtifact(slug, p.action, parsed.timestamp ?? p.ts, p.promptId, { title: p.title, url: resUrl });
                const version = /"version(?:_id)?"\s*:\s*"([^"]{1,40})"/.exec(text)?.[1];
                for (const piece of p.texts) {
                  if (artifactTexts.length >= MAX_ARTIFACT_TEXT_ROWS) break;
                  artifactTexts.push({ slug, url: httpsOnly(resUrl), version, ts: parsed.timestamp ?? p.ts, promptId: p.promptId, ...piece });
                }
                if (diskCandidates.length < 500) for (const f of p.diskFiles) diskCandidates.push({ slug, url: httpsOnly(resUrl), version, ts: parsed.timestamp ?? p.ts, promptId: p.promptId, ...f });
              }
            }
          }
          if (block.type === "tool_result" && block.tool_use_id && pendingEdits.has(block.tool_use_id)) {
            const pe = pendingEdits.get(block.tool_use_id)!;
            pendingEdits.delete(block.tool_use_id);
            if (block.is_error !== true && (churn.has(pe.path) || churn.size < 5000)) {
              const ce = churnOf(pe.path);
              const hist = churnHist.get(pe.path) ?? { pairs: [], writes: [] };
              churnHist.set(pe.path, hist);
              ce.edits++;
              if (parsed.timestamp && ce.editTs!.length < MAX_CHURN_EDIT_TS) ce.editTs!.push(parsed.timestamp);
              if (pe.promptId && ce.prompts.length < MAX_CHURN_PROMPTS && !ce.prompts.includes(pe.promptId)) ce.prompts.push(pe.promptId);
              let reverted = false;
              for (const [o, n] of pe.pairs) {
                if (hist.pairs.some(([po, pn]) => po === n && pn === o && o !== n)) reverted = true;
                if (hist.pairs.length < MAX_EDIT_HISTORY) hist.pairs.push([o, n]);
              }
              if (pe.write !== undefined) {
                // Restoring content from an earlier Write that is not simply the previous one.
                if (hist.writes.slice(0, -1).includes(pe.write) && hist.writes[hist.writes.length - 1] !== pe.write) reverted = true;
                if (hist.writes.length < MAX_EDIT_HISTORY) hist.writes.push(pe.write);
              }
              if (reverted) ce.reverts++;
            }
          }
          if (block.type === "tool_result" && block.is_error === true) {
            const name = (block.tool_use_id && toolNameById.get(block.tool_use_id)) || "unknown";
            meta.toolErrors[name] = (meta.toolErrors[name] ?? 0) + 1;
          }
          if (block.type === "tool_result" && block.tool_use_id && parsed.timestamp) {
            const startTs = toolTsById.get(block.tool_use_id);
            const endTs = Date.parse(parsed.timestamp);
            if (startTs !== undefined && !Number.isNaN(endTs)) {
              toolTsById.delete(block.tool_use_id);
              const delta = endTs - startTs;
              if (delta < 0 || delta > MAX_TOOL_EXEC_MS) lat.toolExecIgnored++;
              else {
                const name = toolNameById.get(block.tool_use_id) ?? "unknown";
                const t = lat.toolExecByTool[name] ?? (lat.toolExecByTool[name] = { count: 0, totalMs: 0, maxMs: 0 });
                t.count++; t.totalMs += delta; if (delta > t.maxMs) t.maxMs = delta;
                lat.toolExecMs += delta; lat.toolExecCount++;
                toolExecIntervals.push([startTs, endTs]);
              }
            }
          }
        }
      }
      continue;
    }

    if (parsed.type !== "assistant") continue;
    const blocks = Array.isArray(parsed.message?.content) ? parsed.message!.content as Array<{ type?: string; text?: string; name?: string; id?: string; input?: { skill?: unknown } }> : [];

    const lineToolUses = blocks.filter((b) => b.type === "tool_use").length;
    const lineMsgId = parsed.message?.id;
    if (lineMsgId && lineToolUses > 0) toolUseByMsg.set(lineMsgId, (toolUseByMsg.get(lineMsgId) ?? 0) + lineToolUses);

    // Latency: one line per content block, so each duration field is a distinct block.
    if (typeof parsed.thinkingDurationMs === "number") {
      lat.thinkingMs += parsed.thinkingDurationMs; lat.thinkingBlocks++;
    }
    if (typeof parsed.toolInputStreamMs === "number") {
      lat.toolInputStreamMs += parsed.toolInputStreamMs; lat.toolInputStreams++;
    }

    // Tool calls: every line carries a different content block, so inspect all lines.
    for (const block of blocks) {
      if (block.type !== "tool_use" || !block.name) continue;
      meta.toolCalls[block.name] = (meta.toolCalls[block.name] ?? 0) + 1;
      if (block.id) {
        toolNameById.set(block.id, block.name);
        const ts = parsed.timestamp ? Date.parse(parsed.timestamp) : NaN;
        if (!Number.isNaN(ts)) toolTsById.set(block.id, ts);
      }
      if (block.id && ARTIFACT_TOOL_ACTIONS[block.name]) {
        const inp = (block as { input?: Record<string, unknown> }).input ?? {};
        const action = ARTIFACT_TOOL_ACTIONS[block.name]!;
        artifactPending.set(block.id, {
          action, ts: parsed.timestamp ?? lastSeenTimestamp ?? "", promptId: lastPromptId,
          // create_from_type's `slug` names the type, not the artifact: the artifact slug only comes from the result.
          slug: action !== "create" && typeof inp.slug === "string" ? inp.slug : undefined,
          title: typeof inp.title === "string" ? inp.title : undefined,
          texts: artifactTextPieces(block.name, inp), diskFiles: artifactDiskFiles(block.name, inp),
        });
      } else if (block.name === "Artifact") {
        const inp = (block as { input?: Record<string, unknown> }).input ?? {};
        const url = typeof inp.url === "string" ? inp.url : undefined;
        const id = url ? ARTIFACT_URL_ID.exec(url)?.[1] : undefined;
        if (id) addArtifact(id, "open", parsed.timestamp ?? lastSeenTimestamp ?? "", lastPromptId, { url });
      }
      if (block.name === "Skill" && typeof block.input?.skill === "string" && block.input.skill && !(block.id && skillToolIds.has(block.id))) {
        if (block.id) skillToolIds.add(block.id);
        const sk = block.input.skill.replace(/^\//, "");
        skills.invocations.push({ ts: parsed.timestamp ?? lastSeenTimestamp ?? "", skill: sk, plugin: skillPlugin(sk), promptId: lastPromptId, source: "tool" });
      }
      {
        const bi = (block as { input?: Record<string, unknown> }).input;
        const bms = parsed.timestamp ? Date.parse(parsed.timestamp) : NaN;
        if (block.name === "Bash" && typeof bi?.command === "string" && Number.isFinite(bms)) {
          lastBashMs = bms;
          for (const tok of bashPathTokens(bi.command)) { if (bashByToken.size < 5000 || bashByToken.has(tok)) bashByToken.set(tok, bms); }
        } else if ((block.name === "Read" || EDIT_TOOLS[block.name]) && Number.isFinite(bms)) {
          const rp = bi?.[EDIT_TOOLS[block.name] ?? "file_path"];
          if (typeof rp === "string" && rp && claudeTouchMs.size < 5000) claudeTouchMs.set(absPath(rp, curCwd), bms);
        }
      }
      if (block.id && EDIT_TOOLS[block.name]) {
        const inp = (block as { input?: Record<string, unknown> }).input ?? {};
        const rawPath = inp[EDIT_TOOLS[block.name]!];
        if (typeof rawPath === "string" && rawPath) {
          const pairs: Array<[string, string]> = [];
          let write: string | undefined;
          if (block.name === "Edit") pairs.push([hash(inp.old_string), hash(inp.new_string)]);
          else if (block.name === "MultiEdit" && Array.isArray(inp.edits)) {
            for (const e of inp.edits as Array<{ old_string?: unknown; new_string?: unknown }>) pairs.push([hash(e?.old_string), hash(e?.new_string)]);
          } else if (block.name === "Write") write = hash(inp.content);
          if (pendingEdits.size < 2000) pendingEdits.set(block.id, { path: absPath(rawPath, curCwd), pairs, write, promptId: lastPromptId });
        }
      }
      if (block.name.startsWith("mcp__")) {
        meta.mcpToolCalls[block.name] = (meta.mcpToolCalls[block.name] ?? 0) + 1;
      }
    }

    const model = parsed.message?.model ?? "claude-sonnet-5-5";

    // Client-generated notices: limit hits and API errors. Never emit turns for synthetic messages.
    const firstText = blocks.find((b) => b.type === "text")?.text ?? "";
    const isLimitHit = /^You've hit your .*limit/i.test(firstText) || firstText.startsWith("You've hit your limit");
    if (model === "<synthetic>" || parsed.isApiErrorMessage === true || firstText.startsWith("API Error")) {
      if (isLimitHit) meta.limitHitCount++;
      else if (parsed.isApiErrorMessage === true || firstText.startsWith("API Error")) meta.apiErrorCount++;
    }
    if (model === "<synthetic>") continue;

    const usage = parsed.message?.usage;
    if (!usage) continue;

    const tokenUsage = {
      input_tokens: usage.input_tokens ?? 0,
      output_tokens: usage.output_tokens ?? 0,
      cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
      cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    };

    const diag = parsed.message?.diagnostics;
    const cacheMissTokens =
      diag?.cache_miss_reason?.cache_missed_input_tokens ?? diag?.cache_missed_input_tokens ?? 0;
    const cacheMissReason = diag?.cache_miss_reason?.type ?? null;
    const ephemeral5mTokens = usage.cache_creation?.ephemeral_5m_input_tokens ?? 0;
    const ephemeral1hTokens = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const cost = calculateCost(tokenUsage, model, { ephemeral5m: ephemeral5mTokens, ephemeral1h: ephemeral1hTokens });
    const thinkingTokens = usage.output_tokens_details?.thinking_tokens ?? 0;
    const messageId = parsed.message?.id ?? null;

    // Later line of an already-seen response: refresh usage from the last line, keep first-line identity.
    const prior = messageId ? turnByMessageId.get(messageId) : undefined;
    if (prior) {
      prior.model = model;
      prior.usage = tokenUsage;
      prior.cost = cost;
      prior.cacheMissTokens = cacheMissTokens;
      prior.cacheMissReason = cacheMissReason;
      prior.ephemeral5mTokens = ephemeral5mTokens;
      prior.ephemeral1hTokens = ephemeral1hTokens;
      prior.thinkingTokens = thinkingTokens;
      if (!prior.effort) prior.effort = effortOf(parsed.effort);
      if (parsed.requestId && !turnByRequestId.has(parsed.requestId)) turnByRequestId.set(parsed.requestId, prior);
      continue;
    }

    if (pendingReqModel) {
      apiReq.compared++;
      if (modelDiffers(pendingReqModel, model)) bump(apiReq.mismatches, `${pendingReqModel} -> ${model}`);
      pendingReqModel = null;
    }

    // Synthetic fallback includes agentId to prevent cross-file UUID collisions when the
    // UUID field is absent: main file and subagent files share the same sessionId but
    // each resets turns.length to 0, so without the agentId they'd generate identical keys.
    const uuid = parsed.uuid ?? `${entry.sessionId}-${entry.agentId ?? "main"}-${turns.length}`;
    if (seenUuids.has(uuid)) continue;
    seenUuids.add(uuid);

    const turn: TurnRecord = {
      uuid,
      parentUuid: parsed.parentUuid ?? null,
      sessionId: parsed.sessionId ?? entry.sessionId,
      projectKey: entry.projectKey,
      timestamp: parsed.timestamp ?? new Date().toISOString(),
      model,
      usage: tokenUsage,
      cost,
      isSubagent: entry.isSubagent,
      agentId: entry.agentId,
      sourceFile: entry.filePath,
      cacheMissTokens,
      cacheMissReason,
      ephemeral5mTokens,
      ephemeral1hTokens,
      messageId,
      thinkingTokens,
      promptId: lastPromptId,
      promptOrigin: lastPromptId ? originByPrompt.get(lastPromptId) ?? null : null,
      toolUseCount: messageId ? 0 : lineToolUses,
      effort: effortOf(parsed.effort),
    };
    turns.push(turn);
    if (messageId) turnByMessageId.set(messageId, turn);
    if (parsed.requestId && !turnByRequestId.has(parsed.requestId)) turnByRequestId.set(parsed.requestId, turn);
  }

  meta.thinkingDrops!.forEach((d, i) => {
    const rid = dropRequestIds[i];
    const turn = rid ? turnByRequestId.get(rid) : undefined;
    if (!turn) return;
    d.turnUuid = turn.uuid;
    d.cacheWriteTokens = turn.usage.cache_creation_input_tokens;
    d.cacheReadTokens = turn.usage.cache_read_input_tokens;
    d.cacheWriteCost = turn.cost.cacheWriteCost;
    d.cacheMissReason = turn.cacheMissReason;
    d.estWasteCost = estimateCacheMissCost(d.cacheWriteTokens, turn.model);
  });

  for (const t of turns) if (t.messageId) t.toolUseCount = toolUseByMsg.get(t.messageId) ?? 0;
  for (const [p, vs] of snapVersions) { if (churn.has(p) || churn.size < 5000) churnOf(p).snapshots = vs.size; }
  meta.contextInjections = aggregateInjections(ctxInjections);
  meta.humanEdits = [...humanEdits.values()].sort((a, b) => b.count - a.count || a.path.localeCompare(b.path)).slice(0, MAX_HUMAN_EDITS).map((e) => ({ ...e, path: relPath(e.path, firstCwd) }));
  meta.fileChurn = capChurn([...churn.values()].map((e) => ({ ...e, path: relPath(e.path, firstCwd) })));
  meta.mcpTools = [...mcpToolSet];
  for (const e of artifactEntries) e.title = e.title ?? artifactTitles.get(e.slug);
  meta.artifacts = mergeArtifactLists(artifactEntries);
  meta.backgroundTasks = [...bgTasks.values()];
  meta.scheduledFires = fires;
  meta.scheduledFireCount = fireCount;
  meta.cronTasks = [...cronTasks.values()];
  skills.listing.names = [...skillNamesListed];
  for (const c of meta.compactEvents) {
    timeline.push({ ts: c.timestamp, kind: "compaction", trigger: c.trigger, preTokens: c.preTokens, postTokens: c.postTokens });
  }
  for (const rc of costBySegment.values()) {
    const start = rc.windows[0]?.start;
    if (start) timeline.push({ ts: start, kind: "segment" });
  }
  meta.timeline = timeline.sort((a, b) => a.ts.localeCompare(b.ts));
  meta.reportedCost = [...costBySegment.values()].reduce<ReportedCost | null>((acc, r) => addReportedCost(acc, r), null);
  lat.toolExecWallMs = unionMs(toolExecIntervals);
  if (diskCandidates.length && diskIndexEnabled()) {
    // Published files that still exist locally: read once per path per parse, bounded by byte budgets (see artifact-disk.ts).
    const budget = { left: MAX_DISK_BYTES_PER_PARSE };
    const read = new Map<string, Awaited<ReturnType<typeof readArtifactDiskFile>>>();
    const seenDisk = new Set<string>();
    for (const c of diskCandidates) {
      if (artifactTexts.length >= MAX_ARTIFACT_TEXT_ROWS) break;
      if (!read.has(c.path)) read.set(c.path, await readArtifactDiskFile(c.path, budget));
      const r = read.get(c.path);
      // Republishing the same unchanged file adds no new text: keep the first version that carried it.
      const dk = `${c.slug}\0${c.as}\0${r?.mtime}`;
      if (r && !seenDisk.has(dk)) artifactTexts.push({ slug: c.slug, url: c.url, version: c.version, ts: c.ts, promptId: c.promptId, kind: "files", field: "content", text: r.text, source: "disk", file: c.as, mtime: r.mtime }), seenDisk.add(dk);
    }
  }
  return { turns, meta, artifactTexts };
}
