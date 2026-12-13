import { readdirSync, statSync } from "fs";
import { join, isAbsolute, resolve, normalize as pathNormalize } from "path";
import { homedir } from "os";
import type { FileChurnEntry, SessionRecord } from "./types.js";
import { filterSessions, promptCostsBySession } from "./prompt-cost.js";

export const MAX_CHURN_FILES = 200;
export const MAX_CHURN_PROMPTS = 50;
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
  return { path, edits: 0, prompts: [], snapshots: 0, reverts: 0 };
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
    if (!hit) { m.set(key, { ...e, path: key, prompts: [...e.prompts] }); continue; }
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
