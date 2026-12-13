import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";

/** One entry of Claude Code's session registry (`~/.claude/sessions/<pid>.json`). cwd/name are intentionally not exposed. */
export interface LiveSessionEntry {
  pid: number;
  sessionId: string;
  startedAt: number; // ms since epoch
  updatedAt: number; // ms since epoch (0 when absent)
  status: string; // "busy" | "idle" | ... (as written by Claude Code), "" when absent
  kind: string;
  entrypoint: string;
  version: string;
  /** Project key derived from the registry cwd (same encoding as ~/.claude/projects dirs), "" when absent. */
  cwdKey: string;
  /** Whether `process.kill(pid, 0)` succeeds right now (a crashed session leaves a stale file). */
  alive: boolean;
}

export function resolveSessionsDir(): string {
  return process.env.CLAUDE_SESSIONS_DIR || join(homedir(), ".claude", "sessions");
}

type Parsed = Omit<LiveSessionEntry, "alive">;
const fileCache = new Map<string, { key: string; entry: Parsed | null }>();

export function isPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } // EPERM: exists, not ours
}

/** Registry entries, per-file parse cached by mtime + size; liveness is checked on every call. Newest update first. */
export function readLiveSessions(dir = resolveSessionsDir()): LiveSessionEntry[] {
  if (!existsSync(dir)) return [];
  let names: string[];
  try { names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch { return []; }
  const out: LiveSessionEntry[] = [];
  for (const name of names) {
    const file = join(dir, name);
    let key = "";
    try { const st = statSync(file); key = `${st.mtimeMs}:${st.size}`; } catch { continue; }
    let hit = fileCache.get(file);
    if (!hit || hit.key !== key) {
      let entry: Parsed | null = null;
      try {
        const o = JSON.parse(readFileSync(file, "utf8"));
        if (typeof o?.pid === "number" && typeof o.sessionId === "string" && o.sessionId) {
          entry = {
            pid: o.pid, sessionId: o.sessionId,
            startedAt: typeof o.startedAt === "number" ? o.startedAt : 0,
            updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0,
            status: typeof o.status === "string" ? o.status : "",
            kind: typeof o.kind === "string" ? o.kind : "",
            entrypoint: typeof o.entrypoint === "string" ? o.entrypoint : "",
            version: typeof o.version === "string" ? o.version : "",
            cwdKey: typeof o.cwd === "string" ? o.cwd.replace(/[^a-zA-Z0-9]/g, "-") : "",
          };
        }
      } catch { /* malformed file */ }
      hit = { key, entry };
      fileCache.set(file, hit);
    }
    if (hit.entry) out.push({ ...hit.entry, alive: isPidAlive(hit.entry.pid) });
  }
  return out.sort((a, b) => Math.max(b.updatedAt, b.startedAt) - Math.max(a.updatedAt, a.startedAt));
}
