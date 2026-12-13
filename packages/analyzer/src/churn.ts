import { readdirSync, statSync } from "fs";
import { join, isAbsolute, resolve, normalize as pathNormalize } from "path";
import { homedir } from "os";
import type { FileChurnEntry, HumanEditEntry, SessionRecord } from "./types.js";
import { filterSessions, promptCostsBySession } from "./prompt-cost.js";

export const MAX_CHURN_FILES = 200;
export const MAX_CHURN_PROMPTS = 50;
export const MAX_CHURN_EDIT_TS = 20;
export const MAX_HUMAN_EDITS = 200;
/** An edited_text_file with no basename match is still attributed to Claude's shell if a same-thread Bash ran this recently. */
export const SHELL_FALLBACK_MS = 120_000;

const BASH_SPLIT = /[\s'"`;|&<>()=,{}\[\]$:]+/;
/** Lookup keys for a file path: its basename and the full path. */
export function tokenKeys(path: string): string[] {
  const base = path.slice(path.lastIndexOf("/") + 1);
  return base ? [base, path] : [path];
}
/**
 * Path-like tokens of a shell command (basenames and normalised full paths), for matching later file changes.
 * Scan only: the command text itself is never stored.
 */
export function bashPathTokens(cmd: string): string[] {
  const out = new Set<string>();
  for (const raw of cmd.split(BASH_SPLIT)) {
    if (!raw || raw.startsWith("-") || raw.length > 300) continue;
    const t = raw.replace(/\/+$/, "");
    if (!t) continue;
    out.add(t);
    const base = t.slice(t.lastIndexOf("/") + 1);
    if (base) out.add(base);
    if (out.size > 200) break;
  }
  return [...out];
}
// Revert-detection history kept per path while parsing (hashes only, never content).
export const MAX_EDIT_HISTORY = 200;

/** Tools that modify a file; value is the input field holding the path. */
export const EDIT_TOOLS: Record<string, string> = { Edit: "file_path", Write: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };

/** Path relative to the session cwd when inside it, else unchanged. */
export function relPath(p: string, cwd: string | undefined | null): string {
  if (cwd && p.startsWith(cwd.endsWith("/") ? cwd : cwd + "/")) return p.slice(cwd.length + (cwd.endsWith("/") ? 0 : 1));
  return p;
}

/** Absolute path: relative paths resolve against cwd (left as-is when cwd is unknown). */
export function absPath(p: string, cwd: string | undefined | null): string {
  if (isAbsolute(p)) return pathNormalize(p);
  return cwd ? resolve(cwd, p) : p;
}

export function emptyChurn(path: string): FileChurnEntry {
  return { path, edits: 0, prompts: [], snapshots: 0, reverts: 0, editTs: [] };
}

/** Keep the top MAX_CHURN_FILES by edits (then snapshots). */
export function capChurn(list: FileChurnEntry[]): FileChurnEntry[] {
  return list.sort((a, b) => b.edits - a.edits || b.snapshots - a.snapshots || a.path.localeCompare(b.path)).slice(0, MAX_CHURN_FILES);
}

export function mergeFileChurn(a: FileChurnEntry[] = [], b: FileChurnEntry[] = []): FileChurnEntry[] {
  const m = new Map<string, FileChurnEntry>();
  for (const e of [...a, ...b]) {
    const key = pathNormalize(e.path);
    const hit = m.get(key);
    if (!hit) { m.set(key, { ...e, path: key, prompts: [...e.prompts], editTs: [...(e.editTs ?? [])] }); continue; }
    hit.editTs = [...(hit.editTs ?? []), ...(e.editTs ?? [])].sort().slice(0, MAX_CHURN_EDIT_TS);
    hit.edits += e.edits; hit.snapshots += e.snapshots; hit.reverts += e.reverts;
    for (const p of e.prompts) if (hit.prompts.length < MAX_CHURN_PROMPTS && !hit.prompts.includes(p)) hit.prompts.push(p);
  }
  return capChurn([...m.values()]);
}

/** Thrash: any exact revert, or many edits spread over several prompts. */
export function isThrash(e: Pick<FileChurnEntry, "edits" | "prompts" | "reverts">): boolean {
  return e.reverts > 0 || (e.edits >= 5 && e.prompts.length >= 3);
}

export interface ChurnFileRow {
  path: string;
  projectName: string;
  sessions: number;
  edits: number;
  prompts: number;
  snapshots: number;
  reverts: number;
  // Cost of the prompts that edited this file (whole prompt cost; prompts list is capped).
  cost: number;
  thrash: boolean;
}

export interface CodeChurn {
  sessionsWithChurn: number;
  files: number;
  totalEdits: number;
  thrashFiles: number;
  totalReverts: number;
  totalSnapshots: number;
  thrashCost: number;
  rows: ChurnFileRow[];
}

/** Per-file churn rows for one session with the cost of prompts that edited each file. */
export function sessionChurnRows(s: SessionRecord): Array<ChurnFileRow & { promptIds: string[] }> {
  const pc = promptCostsBySession(s);
  return (s.meta.fileChurn ?? []).map((e) => ({
    path: e.path, projectName: s.projectName, sessions: 1, edits: e.edits, prompts: e.prompts.length, snapshots: e.snapshots,
    reverts: e.reverts, cost: e.prompts.reduce((a, p) => a + (pc.get(p) ?? 0), 0), thrash: isThrash(e), promptIds: e.prompts,
  }));
}

export function buildCodeChurn(sessions: Iterable<SessionRecord>, opts: { days?: number; project?: string; limit?: number; thrashOnly?: boolean } = {}): CodeChurn {
  const filtered = filterSessions(sessions, opts);
  const by = new Map<string, ChurnFileRow>();
  let sessionsWithChurn = 0;
  for (const s of filtered) {
    const rows = sessionChurnRows(s);
    if (rows.some((r) => r.edits > 0 || r.snapshots > 0)) sessionsWithChurn++;
    for (const r of rows) {
      const key = `${s.projectKey}\0${r.path}`;
      const hit = by.get(key);
      if (!hit) { by.set(key, { path: r.path, projectName: r.projectName, sessions: 1, edits: r.edits, prompts: r.prompts, snapshots: r.snapshots, reverts: r.reverts, cost: r.cost, thrash: false }); continue; }
      hit.sessions++; hit.edits += r.edits; hit.prompts += r.prompts; hit.snapshots += r.snapshots; hit.reverts += r.reverts; hit.cost += r.cost;
    }
  }
  const all = [...by.values()].filter((r) => r.edits > 0);
  for (const r of all) r.thrash = isThrash({ edits: r.edits, prompts: { length: r.prompts } as string[], reverts: r.reverts });
  all.sort((a, b) => b.edits - a.edits || b.cost - a.cost);
  const thrash = all.filter((r) => r.thrash);
  const rows = (opts.thrashOnly ? thrash : all).slice(0, opts.limit ?? 20);
  return {
    sessionsWithChurn, files: all.length, totalEdits: all.reduce((a, r) => a + r.edits, 0), thrashFiles: thrash.length,
    totalReverts: all.reduce((a, r) => a + r.reverts, 0), totalSnapshots: all.reduce((a, r) => a + r.snapshots, 0),
    thrashCost: thrash.reduce((a, r) => a + r.cost, 0), rows,
  };
}

export interface FileHistoryStats {
  exists: boolean;
  // One directory per session id.
  sessionDirs: number;
  backupFiles: number;
  totalBytes: number;
  // Backup file count by version suffix (`<pathhash>@v<N>`).
  byVersion: Record<string, number>;
  // Backups whose name does not match the `<hash>@v<N>` pattern.
  unrecognised: number;
  largestBytes: number;
}

/** Structure of ~/.claude/file-history (names, counts, sizes only; file contents are never read). */
export function readFileHistoryStats(dir = join(process.env.CLAUDE_HOME_DIR || join(homedir(), ".claude"), "file-history")): FileHistoryStats {
  const out: FileHistoryStats = { exists: false, sessionDirs: 0, backupFiles: 0, totalBytes: 0, byVersion: {}, unrecognised: 0, largestBytes: 0 };
  let sessions: string[];
  try { sessions = readdirSync(dir); out.exists = true; } catch { return out; }
  for (const sd of sessions) {
    let files: string[];
    try { files = readdirSync(join(dir, sd)); } catch { continue; }
    out.sessionDirs++;
    for (const f of files) {
      let size = 0;
      try { size = statSync(join(dir, sd, f)).size; } catch { continue; }
      out.backupFiles++; out.totalBytes += size; if (size > out.largestBytes) out.largestBytes = size;
      const m = /^[0-9a-f]+@v(\d+)$/.exec(f);
      if (m) out.byVersion[`v${m[1]}`] = (out.byVersion[`v${m[1]}`] ?? 0) + 1; else out.unrecognised++;
    }
  }
  return out;
}

export function mergeHumanEdits(a: HumanEditEntry[] = [], b: HumanEditEntry[] = []): HumanEditEntry[] {
  const m = new Map<string, HumanEditEntry>();
  for (const e of [...a, ...b]) {
    const key = pathNormalize(e.path);
    const hit = m.get(key);
    if (!hit) { m.set(key, { ...e, path: key }); continue; }
    hit.count += e.count; hit.shellCount += e.shellCount; hit.outsideCount += e.outsideCount;
    if (e.firstOutsideTs && (!hit.firstOutsideTs || e.firstOutsideTs < hit.firstOutsideTs)) hit.firstOutsideTs = e.firstOutsideTs;
    if (e.firstTs < hit.firstTs) hit.firstTs = e.firstTs;
    if (e.lastTs > hit.lastTs) hit.lastTs = e.lastTs;
  }
  return [...m.values()].sort((x, y) => y.count - x.count || x.path.localeCompare(y.path)).slice(0, MAX_HUMAN_EDITS);
}

export interface HumanEditRow {
  path: string;
  projectName: string;
  sessions: number;
  // edited_text_file notices (times the user's outside edit was detected).
  userEdits: number;
  // Changes caused by Claude's own shell/git commands in the same thread (not your edits).
  shellEdits: number;
  // Claude's successful edits to the same file in the same sessions.
  claudeEdits: number;
  // The user touched the file after Claude edited it (in some session).
  touchedUp: boolean;
  // Median minutes from Claude's last edit before the user's first touch to that touch; null when not dated.
  minutesAfterClaude: number | null;
  lastTs: string;
}

export interface HumanEdits {
  sessionsInScope: number;
  sessionsWithEdits: number;
  // Distinct (project, file) the user edited outside Claude.
  files: number;
  totalEdits: number;
  // Changes to files Claude had read, explained by Claude's own Bash commands (sed -i, prettier, git checkout, ...): excluded from every figure above and below.
  shellEdits: number;
  shellFiles: number;
  // Distinct (project, file) Claude edited successfully.
  claudeEditedFiles: number;
  // Of those, files the user then touched after Claude's edit.
  touchedUpFiles: number;
  touchedUpPct: number;
  // Minutes from Claude's last edit (before the user's first touch) to the touch, per touched-up file with dated edits.
  medianMinutes: number | null;
  p90Minutes: number | null;
  datedFiles: number;
  rows: HumanEditRow[];
}

const quantile = (sorted: number[], q: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : null;

/**
 * "Your edits vs Claude's": files the user edited outside Claude mid-session (edited_text_file) joined with code churn.
 * A file is "touched up after Claude" when, in one session, Claude edited it and the user's first outside edit came
 * after one of Claude's edits (dated by FileChurnEntry.editTs; an undated Claude edit counts as touched up without minutes).
 */
export function buildHumanEdits(sessions: Iterable<SessionRecord>, opts: { days?: number; project?: string; limit?: number } = {}): HumanEdits {
  const list = filterSessions(sessions, opts);
  interface Agg { path: string; projectName: string; sess: Set<string>; user: number; shell: number; claude: number; touched: boolean; mins: number[]; lastTs: string }
  const by = new Map<string, Agg>();
  const claudeKeys = new Set<string>();
  const touchedKeys = new Set<string>();
  const minutesByKey = new Map<string, number>();
  let sessionsWithEdits = 0, totalEdits = 0, shellEdits = 0;
  const get = (s: SessionRecord, path: string) => {
    const key = `${s.projectKey}\0${path}`;
    let a = by.get(key);
    if (!a) { a = { path, projectName: s.projectName, sess: new Set(), user: 0, shell: 0, claude: 0, touched: false, mins: [], lastTs: "" }; by.set(key, a); }
    return { key, a };
  };
  for (const s of list) {
    const churn = new Map((s.meta.fileChurn ?? []).filter((c) => c.edits > 0).map((c) => [pathNormalize(c.path), c]));
    for (const c of churn.values()) claudeKeys.add(`${s.projectKey}\0${pathNormalize(c.path)}`);
    const he = s.meta.humanEdits ?? [];
    if (he.some((h) => h.outsideCount > 0)) sessionsWithEdits++;
    for (const h of he) {
      const path = pathNormalize(h.path);
      const { key, a } = get(s, path);
      a.shell += h.shellCount; shellEdits += h.shellCount;
      if (h.outsideCount <= 0) continue;
      a.sess.add(s.sessionId); a.user += h.outsideCount; totalEdits += h.outsideCount;
      if (h.lastTs > a.lastTs) a.lastTs = h.lastTs;
      const c = churn.get(path);
      if (!c) continue;
      a.claude += c.edits;
      const first = Date.parse(h.firstOutsideTs || h.firstTs);
      const before = (c.editTs ?? []).map((t) => Date.parse(t)).filter((t) => Number.isFinite(t) && t <= first);
      if (before.length > 0) {
        a.touched = true; touchedKeys.add(key);
        const mins = (first - Math.max(...before)) / 60000;
        a.mins.push(mins);
        const prev = minutesByKey.get(key);
        if (prev === undefined || mins < prev) minutesByKey.set(key, mins);
      } else if ((c.editTs ?? []).length === 0) { a.touched = true; touchedKeys.add(key); }
    }
  }
  const mins = [...minutesByKey.values()].sort((x, y) => x - y);
  const rows: HumanEditRow[] = [...by.values()].filter((a) => a.user > 0 || a.shell > 0).map((a) => {
    const m = [...a.mins].sort((x, y) => x - y);
    return { path: a.path, projectName: a.projectName, sessions: a.sess.size, userEdits: a.user, shellEdits: a.shell, claudeEdits: a.claude, touchedUp: a.touched, minutesAfterClaude: m.length ? quantile(m, 0.5) : null, lastTs: a.lastTs };
  }).sort((x, y) => Number(y.touchedUp) - Number(x.touchedUp) || y.userEdits - x.userEdits || x.path.localeCompare(y.path));
  const touchedUpFiles = [...touchedKeys].filter((k) => claudeKeys.has(k)).length;
  return {
    sessionsInScope: list.length, sessionsWithEdits, files: [...by.values()].filter((a) => a.user > 0).length, totalEdits, shellEdits, shellFiles: [...by.values()].filter((a) => a.shell > 0).length, claudeEditedFiles: claudeKeys.size, touchedUpFiles,
    touchedUpPct: claudeKeys.size ? touchedUpFiles / claudeKeys.size : 0,
    medianMinutes: quantile(mins, 0.5), p90Minutes: quantile(mins, 0.9), datedFiles: mins.length,
    rows: opts.limit ? rows.slice(0, opts.limit) : rows,
  };
}
