import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { filterSessions, promptCostsBySession } from "./prompt-cost.js";
import type { BackgroundTaskMeta, CronTaskMeta, ScheduledFireMeta, SessionRecord } from "./types.js";

export const MAX_BACKGROUND_TASKS = 500;
export const MAX_SCHEDULED_FIRES = 500;
const DESC_MAX = 120;
const TERMINAL = new Set(["completed", "failed", "killed", "stopped", "cancelled", "canceled", "error", "timeout", "done"]);
const FAILURES = new Set(["failed", "killed", "error", "timeout"]);

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

export function normaliseTaskKind(raw: unknown): string {
  const t = str(raw)?.toLowerCase();
  if (!t) return "other";
  if (t.includes("bash") || t.includes("shell")) return "shell";
  if (t.includes("agent")) return "agent";
  return t;
}

function clip(s: string): string {
  return s.length > DESC_MAX ? s.slice(0, DESC_MAX - 1) + "…" : s;
}

/** Fold one task_status attachment into the per-file task map (first sighting = start, terminal status = end). */
export function recordTaskStatus(tasks: Map<string, BackgroundTaskMeta>, a: Record<string, unknown>, ts: string): void {
  const id = str(a.taskId) ?? str(a.id);
  if (!id) return;
  const status = (str(a.status) ?? "unknown").toLowerCase();
  let t = tasks.get(id);
  if (!t) {
    if (tasks.size >= MAX_BACKGROUND_TASKS) return;
    t = { id, kind: normaliseTaskKind(a.taskType ?? a.kind), status };
    // A task first seen already finished has no known start (duration stays unknown).
    if (ts && !TERMINAL.has(status)) t.startTs = ts;
    tasks.set(id, t);
  }
  t.status = status;
  const desc = str(a.description);
  if (desc && !t.description) t.description = clip(desc);
  if (TERMINAL.has(status) && ts) t.endTs = ts;
  finishTask(t);
}

function finishTask(t: BackgroundTaskMeta): void {
  if (t.startTs && t.endTs) {
    const d = Date.parse(t.endTs) - Date.parse(t.startTs);
    if (Number.isFinite(d) && d >= 0) t.durationMs = d;
  }
}

export const MAX_CRON_TASKS = 200;

/** Fold a session_cron_carry attachment's `tasks` (id, cron, recurring, createdAt ms) into the per-file map. */
export function recordCronCarry(map: Map<string, CronTaskMeta>, a: Record<string, unknown>): void {
  if (!Array.isArray(a.tasks)) return;
  for (const raw of a.tasks) {
    const t = raw as Record<string, unknown> | null;
    const id = str(t?.id), cron = str(t?.cron);
    if (!t || !id || !cron || map.has(id) || map.size >= MAX_CRON_TASKS) continue;
    const c: CronTaskMeta = { id, cron: cron.slice(0, 60) };
    if (typeof t.recurring === "boolean") c.recurring = t.recurring;
    if (typeof t.createdAt === "number" && Number.isFinite(t.createdAt)) c.createdAt = new Date(t.createdAt).toISOString();
    map.set(id, c);
  }
}

export function mergeCronTasks(a?: CronTaskMeta[], b?: CronTaskMeta[]): CronTaskMeta[] {
  const m = new Map<string, CronTaskMeta>();
  for (const c of [...(a ?? []), ...(b ?? [])]) if (!m.has(c.id)) m.set(c.id, c);
  return [...m.values()].slice(0, MAX_CRON_TASKS);
}

export function recordScheduledFire(fires: ScheduledFireMeta[], rec: Record<string, unknown>, ts: string): void {
  const f: ScheduledFireMeta = { ts };
  const schedule = str(rec.cron) ?? str(rec.schedule) ?? str(rec.cronExpression);
  const taskId = str(rec.taskId) ?? str(rec.jobId) ?? str(rec.id);
  const promptId = str(rec.promptId);
  if (schedule) f.schedule = schedule.slice(0, 60);
  if (taskId) f.taskId = taskId;
  if (promptId) f.promptId = promptId;
  fires.push(f);
  // Bounded: drop the oldest so `lastFire` keeps advancing (exact totals live in SessionMeta.scheduledFireCount).
  if (fires.length > MAX_SCHEDULED_FIRES) fires.shift();
}

export function mergeBackgroundTasks(a?: BackgroundTaskMeta[], b?: BackgroundTaskMeta[]): BackgroundTaskMeta[] {
  const m = new Map<string, BackgroundTaskMeta>();
  for (const t of [...(a ?? []), ...(b ?? [])]) {
    const prev = m.get(t.id);
    if (!prev) { m.set(t.id, { ...t }); continue; }
    const startTs = [prev.startTs, t.startTs].filter(Boolean).sort()[0];
    const prevEnd = prev.endTs ?? "", curEnd = t.endTs ?? "";
    // Keep the status of whichever record is terminal / ends later; a running record never overrides a terminal one.
    const takeNew = curEnd > prevEnd || (!prevEnd && !curEnd);
    const merged: BackgroundTaskMeta = { ...(takeNew ? { ...prev, ...t } : { ...t, ...prev }) };
    if (startTs) merged.startTs = startTs;
    merged.description = prev.description ?? t.description;
    delete merged.durationMs;
    finishTask(merged);
    m.set(t.id, merged);
  }
  return [...m.values()].slice(0, MAX_BACKGROUND_TASKS);
}

export function mergeScheduledFires(a?: ScheduledFireMeta[], b?: ScheduledFireMeta[]): ScheduledFireMeta[] {
  return [...(a ?? []), ...(b ?? [])].sort((x, y) => x.ts.localeCompare(y.ts)).slice(-MAX_SCHEDULED_FIRES);
}

// ── ~/.claude/jobs ───────────────────────────────────────────────────────────

export interface ScheduledJob {
  id: string;
  name: string;
  // Cron/schedule expression when the job state declares one.
  schedule?: string;
  // Job state as reported (e.g. running, blocked, idle).
  state?: string;
  backend?: string;
  enabled: boolean;
  createdAt?: string;
  // updatedAt of the job state, else the last timeline entry.
  lastRun?: string;
  sessionId?: string;
  timelineEntries: number;
}

export function resolveJobsDir(): string {
  return process.env.CLAUDE_JOBS_DIR || join(homedir(), ".claude", "jobs");
}

interface TimelineSummary { key: string; entries: number; lastAt?: string }
const timelineCache = new Map<string, TimelineSummary>();

/** Counts non-empty lines and the last string `at` in a JSONL file, reading in chunks; cached by path + mtime + size. */
function summariseTimeline(path: string): { entries: number; lastAt?: string } {
  let st;
  try { st = statSync(path); } catch { return { entries: 0 }; }
  const key = `${st.mtimeMs}:${st.size}`;
  const hit = timelineCache.get(path);
  if (hit && hit.key === key) return hit;
  let entries = 0, lastAt: string | undefined;
  const onLine = (line: string) => {
    if (!line.trim()) return;
    entries++;
    try { const at = (JSON.parse(line) as { at?: unknown }).at; if (typeof at === "string") lastAt = at; } catch { /* skip */ }
  };
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(65536);
    let carry = "", n: number;
    while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) {
      const parts = (carry + buf.toString("utf8", 0, n)).split("\n");
      carry = parts.pop() ?? "";
      for (const p of parts) onLine(p);
    }
    onLine(carry);
  } finally { closeSync(fd); }
  const res = { key, entries, lastAt };
  timelineCache.set(path, res);
  return res;
}

/** Lists `<jobs>/<id>/state.json` entries (names, states and times only; intent/detail text is never read into output). */
export function readScheduledJobs(dir = resolveJobsDir()): ScheduledJob[] {
  if (!existsSync(dir)) return [];
  const out: ScheduledJob[] = [];
  for (const id of readdirSync(dir)) {
    const jobDir = join(dir, id);
    try { if (!statSync(jobDir).isDirectory()) continue; } catch { continue; }
    const stateFile = join(jobDir, "state.json");
    if (!existsSync(stateFile)) continue;
    let s: Record<string, unknown>;
    try { s = JSON.parse(readFileSync(stateFile, "utf8")) as Record<string, unknown>; } catch { continue; }
    if (!s || typeof s !== "object") continue;
    const tl = join(jobDir, "timeline.jsonl");
    const { entries, lastAt } = existsSync(tl) ? summariseTimeline(tl) : { entries: 0, lastAt: undefined };
    const state = str(s.state);
    const disabled = s.enabled === false || state === "disabled" || state === "paused";
    out.push({
      id,
      name: clip(str(s.name) ?? id),
      schedule: str(s.schedule) ?? str(s.cron),
      state,
      backend: str(s.backend),
      enabled: !disabled,
      createdAt: str(s.createdAt),
      lastRun: str(s.updatedAt) ?? lastAt,
      sessionId: str(s.sessionId),
      timelineEntries: entries,
    });
  }
  return out.sort((a, b) => (b.lastRun ?? "").localeCompare(a.lastRun ?? ""));
}

// ── Analytics ────────────────────────────────────────────────────────────────

export interface BackgroundKindRow {
  kind: string;
  count: number;
  completed: number;
  failed: number;
  running: number;
  medianMs: number;
  p90Ms: number;
}

export interface BackgroundTaskRow {
  id: string;
  sessionId: string;
  projectKey: string;
  projectName: string;
  kind: string;
  status: string;
  startTs?: string;
  endTs?: string;
  durationMs?: number;
  description?: string;
}

export interface OriginCostRow {
  prompts: number;
  cost: number;
  avgCostPerPrompt: number;
}

export interface JobRollupRow {
  // Job id from ~/.claude/jobs, or the taskId/schedule key seen on fires in logs.
  key: string;
  name: string;
  schedule?: string;
  state?: string;
  enabled?: boolean;
  // From session_cron_carry: false for one-shot cron tasks.
  recurring?: boolean;
  lastRun?: string;
  fires: number;
  lastFire?: string;
  // The job's own session cost when it is in scope, else the cost of prompts identified via fire promptIds.
  cost: number;
  inJobsDir: boolean;
}

export interface BackgroundAnalytics {
  sessionsInScope: number;
  sessionsWithTasks: number;
  totalTasks: number;
  byStatus: Record<string, number>;
  byKind: BackgroundKindRow[];
  // completed / (completed + failed); running/unknown tasks excluded. null when no finished tasks.
  successRate: number | null;
  duration: { count: number; medianMs: number; p90Ms: number; totalMs: number };
  // Prompts started by a finished background task (origin task_notification) and by scheduled fires (origin scheduled).
  taskNotificationPrompts: OriginCostRow;
  scheduledPrompts: OriginCostRow;
  totalFires: number;
  jobs: JobRollupRow[];
  tasks: BackgroundTaskRow[];
}

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
const originRow = (prompts: number, cost: number): OriginCostRow => ({ prompts, cost, avgCostPerPrompt: prompts ? cost / prompts : 0 });

export function buildBackgroundAnalytics(
  sessions: Iterable<SessionRecord>,
  opts: { days?: number; project?: string; limit?: number; jobs?: ScheduledJob[] } = {},
): BackgroundAnalytics {
  const list = filterSessions(sessions, opts);
  const jobs = opts.jobs ?? readScheduledJobs();

  const byStatus: Record<string, number> = {};
  const kinds = new Map<string, { count: number; completed: number; failed: number; running: number; durs: number[] }>();
  const allDurs: number[] = [];
  const rows: BackgroundTaskRow[] = [];
  let sessionsWithTasks = 0, completed = 0, failed = 0, totalFires = 0;
  let notifPrompts = 0, notifCost = 0, schedPrompts = 0, schedCost = 0;

  interface Fire { key: string; schedule?: string; fires: number; lastFire?: string; cost: number }
  const fireAgg = new Map<string, Fire>();
  const cronDefs = new Map<string, CronTaskMeta>();

  for (const s of list) {
    // Prompt cost (all turns incl. subagents, each prompt once) and origin, resolved across main + subagent turns.
    const promptCost = promptCostsBySession(s), promptOrigin = new Map<string, string>();
    for (const t of s.turns) if (t.promptId && t.promptOrigin && !promptOrigin.has(t.promptId)) promptOrigin.set(t.promptId, t.promptOrigin);
    for (const [pid, cost] of promptCost) {
      const o = promptOrigin.get(pid);
      if (o === "task_notification") { notifPrompts++; notifCost += cost; }
      else if (o === "scheduled") { schedPrompts++; schedCost += cost; }
    }

    for (const c of s.meta.cronTasks ?? []) if (!cronDefs.has(c.id)) cronDefs.set(c.id, c);
    const tasks = s.meta.backgroundTasks ?? [];
    if (tasks.length) sessionsWithTasks++;
    for (const t of tasks) {
      byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
      const k = kinds.get(t.kind) ?? { count: 0, completed: 0, failed: 0, running: 0, durs: [] };
      k.count++;
      if (t.status === "completed" || t.status === "done") { k.completed++; completed++; }
      else if (FAILURES.has(t.status)) { k.failed++; failed++; }
      else if (!TERMINAL.has(t.status)) k.running++;
      if (t.durationMs != null) { k.durs.push(t.durationMs); allDurs.push(t.durationMs); }
      kinds.set(t.kind, k);
      rows.push({ id: t.id, sessionId: s.sessionId, projectKey: s.projectKey, projectName: s.projectName, kind: t.kind, status: t.status,
        startTs: t.startTs, endTs: t.endTs, durationMs: t.durationMs, description: t.description });
    }

    const fireList = s.meta.scheduledFires ?? [];
    totalFires += s.meta.scheduledFireCount ?? fireList.length;
    for (const f of fireList) {
      const key = f.taskId ?? f.schedule ?? "unknown";
      const a = fireAgg.get(key) ?? { key, schedule: f.schedule, fires: 0, cost: 0 };
      a.fires++;
      a.schedule = a.schedule ?? f.schedule;
      if (!a.lastFire || f.ts > a.lastFire) a.lastFire = f.ts;
      if (f.promptId && promptCost.has(f.promptId)) a.cost += promptCost.get(f.promptId)!;
      fireAgg.set(key, a);
    }
  }

  const rollup = new Map<string, JobRollupRow>();
  for (const j of jobs) {
    const f = fireAgg.get(j.id);
    const sess = j.sessionId ? list.find((s) => s.sessionId === j.sessionId) : undefined;
    rollup.set(j.id, {
      key: j.id, name: j.name, schedule: j.schedule, state: j.state, enabled: j.enabled, lastRun: j.lastRun,
      fires: f?.fires ?? 0, lastFire: f?.lastFire, cost: sess ? sess.totalCost : (f?.cost ?? 0), inJobsDir: true,
    });
  }
  for (const key of new Set([...fireAgg.keys(), ...cronDefs.keys()])) {
    if (rollup.has(key)) continue;
    const f = fireAgg.get(key), c = cronDefs.get(key);
    rollup.set(key, {
      key, name: key, schedule: f?.schedule ?? c?.cron, recurring: c?.recurring, fires: f?.fires ?? 0, lastFire: f?.lastFire,
      cost: f?.cost ?? 0, inJobsDir: false,
    });
  }

  const byKind: BackgroundKindRow[] = [...kinds.entries()].map(([kind, k]) => {
    const d = [...k.durs].sort((a, b) => a - b);
    return { kind, count: k.count, completed: k.completed, failed: k.failed, running: k.running, medianMs: pct(d, 0.5), p90Ms: pct(d, 0.9) };
  }).sort((a, b) => b.count - a.count);
  const d = [...allDurs].sort((a, b) => a - b);
  const finished = completed + failed;
  const limit = opts.limit ?? 100;

  return {
    sessionsInScope: list.length,
    sessionsWithTasks,
    totalTasks: rows.length,
    byStatus,
    byKind,
    successRate: finished ? completed / finished : null,
    duration: { count: d.length, medianMs: pct(d, 0.5), p90Ms: pct(d, 0.9), totalMs: d.reduce((a, c) => a + c, 0) },
    taskNotificationPrompts: originRow(notifPrompts, notifCost),
    scheduledPrompts: originRow(schedPrompts, schedCost),
    totalFires,
    jobs: [...rollup.values()].sort((a, b) => b.fires - a.fires || (b.lastRun ?? "").localeCompare(a.lastRun ?? "")),
    tasks: rows.sort((a, b) => (b.startTs ?? "").localeCompare(a.startTs ?? "")).slice(0, limit),
  };
}
