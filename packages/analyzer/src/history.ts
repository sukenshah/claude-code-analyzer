import { existsSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { getProjectName } from "./scanner.js";
import { promptCostsBySession } from "./prompt-cost.js";
import type { SessionRecord } from "./types.js";

export interface HistoryEntry {
  ts: number; // ms since epoch
  project: string; // cwd path as typed
  projectKey: string; // ~/.claude/projects directory name for that cwd
  text: string; // full display text
  sessionId?: string;
}

export interface PromptHit {
  ts: number;
  project: string;
  projectKey: string;
  projectName: string;
  text: string;
  sessionId?: string;
  promptId?: string;
  // Cost of the linked prompt (incl. subagent turns); undefined when no prompt-level match.
  promptCost?: number;
  // Origin of the linked prompt (human, scheduled, task_notification, ...) from the session timeline.
  origin?: string;
  // [start, end) offsets of matches inside `text`.
  matchRanges: Array<[number, number]>;
}

export interface PromptSearchOptions {
  project?: string;
  days?: number;
  limit?: number;
  regex?: boolean;
  // Sessions (from analyze()) used to link hits to a session and prompt cost.
  sessions?: Iterable<SessionRecord>;
  // Time budget for regex scans in ms (default REGEX_BUDGET_MS).
  budgetMs?: number;
  // Override "now" (tests).
  now?: number;
}

export interface PromptSearchResult {
  hits: PromptHit[];
  total: number; // matches before the limit
  error?: string; // e.g. invalid regex
  truncated?: boolean; // regex scan stopped at the time budget; results are partial
}

/** Claude Code's projects-dir encoding of a cwd: every non-alphanumeric char becomes "-". */
export function encodeProjectKey(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

export function resolveHistoryFile(): string {
  return process.env.CLAUDE_HISTORY_FILE || join(homedir(), ".claude", "history.jsonl");
}

const historyCache = new Map<string, { key: string; entries: HistoryEntry[] }>();

/** Parsed history entries, cached per file by mtime + size. Treat the returned array as read-only. */
export function readPromptHistory(file = resolveHistoryFile()): HistoryEntry[] {
  if (!existsSync(file)) return [];
  let key = "";
  try { const st = statSync(file); key = `${st.mtimeMs}:${st.size}`; } catch { return []; }
  const hit = historyCache.get(file);
  if (hit && hit.key === key) return hit.entries;
  const out: HistoryEntry[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (typeof o?.display !== "string" || typeof o.timestamp !== "number") continue;
      const project = typeof o.project === "string" ? o.project : "";
      out.push({
        ts: o.timestamp, project, projectKey: encodeProjectKey(project), text: o.display,
        sessionId: typeof o.sessionId === "string" && o.sessionId ? o.sessionId : undefined,
      });
    } catch { /* skip malformed line */ }
  }
  historyCache.set(file, { key, entries: out });
  return out;
}

const LINK_WINDOW_MS = 120_000;

interface PromptPoint { ts: number; promptId: string; origin?: string }
interface SessionIdx { sessionId: string; projectKey: string; start: number; end: number; prompts: PromptPoint[]; cost: Map<string, number> }

function indexSessions(sessions: Iterable<SessionRecord>): SessionIdx[] {
  const out: SessionIdx[] = [];
  for (const s of sessions) {
    const cost = promptCostsBySession(s);
    const prompts: PromptPoint[] = [];
    for (const e of s.meta.timeline ?? []) {
      if (e.kind === "prompt" && e.promptId) prompts.push({ ts: Date.parse(e.ts), promptId: e.promptId, origin: e.origin });
    }
    out.push({ sessionId: s.sessionId, projectKey: s.projectKey, start: Date.parse(s.firstTimestamp), end: Date.parse(s.lastTimestamp), prompts, cost });
  }
  return out;
}

function nearestPrompt(s: SessionIdx, ts: number): PromptPoint | undefined {
  let best: PromptPoint | undefined, bestD = LINK_WINDOW_MS + 1;
  for (const p of s.prompts) {
    const d = Math.abs(p.ts - ts);
    if (d < bestD) { best = p; bestD = d; }
  }
  return best;
}

function link(h: HistoryEntry, idx: SessionIdx[]): { sessionId?: string; promptId?: string; promptCost?: number; origin?: string } {
  let s: SessionIdx | undefined;
  if (h.sessionId) s = idx.find((x) => x.sessionId === h.sessionId);
  if (!s && !h.sessionId) {
    // Time-range match among sessions of the same project; prefer the one with the closest prompt.
    const cands = idx.filter((x) => x.projectKey === h.projectKey && h.ts >= x.start - LINK_WINDOW_MS && h.ts <= x.end + LINK_WINDOW_MS);
    let bestD = Infinity;
    for (const c of cands) {
      const p = nearestPrompt(c, h.ts);
      const d = p ? Math.abs(p.ts - h.ts) : LINK_WINDOW_MS * 2;
      if (d < bestD) { bestD = d; s = c; }
    }
  }
  if (!s) return h.sessionId ? { sessionId: h.sessionId } : {};
  const p = nearestPrompt(s, h.ts);
  if (!p || !s.cost.has(p.promptId)) return { sessionId: s.sessionId };
  return { sessionId: s.sessionId, promptId: p.promptId, promptCost: s.cost.get(p.promptId), origin: p.origin };
}

export const MAX_REGEX_LENGTH = 200;
export const REGEX_BUDGET_MS = 1500;
// Group containing a quantifier that is itself quantified, e.g. (a+)+ or (.*)* or (a*){2,}.
export const NESTED_QUANTIFIER = /\([^)]*[+*][^)]*\)[+*{]/;

/** Case-insensitive substring (default) or regex search over everything typed to Claude Code, newest first. */
export function searchPrompts(query: string, opts: PromptSearchOptions = {}, history?: HistoryEntry[]): PromptSearchResult {
  const q = query ?? "";
  let re: RegExp;
  if (opts.regex) {
    if (q.length > MAX_REGEX_LENGTH) return { hits: [], total: 0, error: `Regex too long (max ${MAX_REGEX_LENGTH} characters)` };
    if (NESTED_QUANTIFIER.test(q)) return { hits: [], total: 0, error: "Regex rejected: nested quantifiers (e.g. (a+)+) can hang the search" };
  }
  try {
    re = opts.regex
      ? new RegExp(q, "gi")
      : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  } catch (e) {
    return { hits: [], total: 0, error: `Invalid regex: ${(e as Error).message}` };
  }
  const entries = history ?? readPromptHistory();
  const now = opts.now ?? Date.now();
  const cutoff = opts.days && opts.days > 0 ? now - opts.days * 86400_000 : 0;
  const proj = opts.project?.toLowerCase();
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 50;

  const matched: Array<{ h: HistoryEntry; ranges: Array<[number, number]> }> = [];
  const deadline = Date.now() + (opts.budgetMs ?? REGEX_BUDGET_MS);
  let truncated = false;
  for (const h of entries) {
    if (opts.regex && Date.now() > deadline) { truncated = true; break; }
    if (h.ts < cutoff) continue;
    if (proj && !h.project.toLowerCase().includes(proj) && !h.projectKey.toLowerCase().includes(proj)) continue;
    const ranges: Array<[number, number]> = [];
    if (q === "") {
      // empty query lists everything
    } else {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(h.text)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        ranges.push([m.index, m.index + m[0].length]);
        if (ranges.length >= 50) break;
      }
      if (ranges.length === 0) continue;
    }
    matched.push({ h, ranges });
  }
  matched.sort((a, b) => b.h.ts - a.h.ts);
  const idx = opts.sessions ? indexSessions(opts.sessions) : [];
  const hits: PromptHit[] = matched.slice(0, limit).map(({ h, ranges }) => ({
    ts: h.ts, project: h.project, projectKey: h.projectKey, projectName: getProjectName(h.projectKey),
    text: h.text, matchRanges: ranges, ...link(h, idx),
  }));
  return truncated ? { hits, total: matched.length, truncated } : { hits, total: matched.length };
}
