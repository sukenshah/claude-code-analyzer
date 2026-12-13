import { buildArtifactAnalytics } from "./artifacts.js";
import type { ArtifactRow } from "./artifacts.js";
import { filterSessions } from "./prompt-cost.js";
import { ftsArtifactText, iterArtifactText, artifactTextMeta } from "./cache.js";
import type { ArtifactTextDbRow } from "./cache.js";
import { MAX_REGEX_LENGTH, REGEX_BUDGET_MS, NESTED_QUANTIFIER } from "./history.js";
import type { SessionRecord } from "./types.js";

export const ARTIFACT_SEARCH_FIELDS = ["title", "content", "prompts", "meta"] as const;
/** title; content (HTML text, edit text, served file names); prompts (the prompts that produced versions); meta (slug/url, project, session title). */
export type ArtifactSearchField = (typeof ARTIFACT_SEARCH_FIELDS)[number];
export type ArtifactKindFilter = "publish" | "edit" | "files" | "create";

export interface ArtifactSearchOptions {
  q?: string;
  regex?: boolean;
  /** Substring match on project key/name. */
  project?: string;
  /** Exact project key (UI). */
  projectKey?: string;
  days?: number;
  /** Fields to search (default all). */
  fields?: ArtifactSearchField[];
  /** Only artifacts with at least one version of this kind. */
  kind?: ArtifactKindFilter;
  /** Only artifacts with stored text content (publish_version HTML or edit_version text). */
  hasContent?: boolean;
  limit?: number;
  /** Sessions from analyze(). */
  sessions: Iterable<SessionRecord>;
  budgetMs?: number;
}

export interface ArtifactSnippet {
  field: "title" | "content" | "prompt" | "slug" | "project" | "session";
  /** Text window (about ±80 chars around the first match); `clipStart`/`clipEnd` say it was cut. */
  text: string;
  ranges: Array<[number, number]>;
  clipStart: boolean;
  clipEnd: boolean;
  version?: string;
  ts?: string;
  kind?: string;
  /** Text came from a published file read from disk: its served name, mtime, and whether it changed after the publish. */
  file?: string;
  disk?: { mtime: string; newer: boolean };
  sessionId?: string;
  promptId?: string;
}

export interface ArtifactSearchHit {
  slug: string;
  title?: string;
  url?: string;
  projectKey: string;
  projectName: string;
  projectNames: string[];
  sessions: number;
  sessionIds: string[];
  primarySessionId: string;
  versions: number;
  firstTs: string;
  lastTs: string;
  cost: number;
  kinds: string[];
  hasContent: boolean;
  score: number;
  snippets: ArtifactSnippet[];
}

export interface ArtifactRailRow { slug: string; title?: string; url?: string; versions: number; cost: number; primarySessionId: string }

export interface ArtifactSearchResult {
  hits: ArtifactSearchHit[];
  total: number;
  /** Artifacts in scope before the query. */
  scopeArtifacts: number;
  withContent: number;
  mostRevised: ArtifactRailRow[];
  mostExpensive: ArtifactRailRow[];
  error?: string;
  truncated?: boolean;
}

const WINDOW = 80;
const MAX_SNIPPETS = 3;
const FTS_LIMIT = 4000;

/** Replace `<tag ...>` / `</tag>` with a space. Linear indexOf scan (a regex like /<[a-z][^>]*>/ is quadratic on "<a<a<a..."). */
function stripTags(x: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < x.length) {
    const lt = x.indexOf("<", i);
    if (lt === -1) { out.push(x.slice(i)); break; }
    out.push(x.slice(i, lt));
    const n = x[lt + 1] === "/" ? lt + 2 : lt + 1;
    if (!/[a-z]/i.test(x[n] ?? "")) { out.push("<"); i = lt + 1; continue; }
    const gt = x.indexOf(">", n);
    if (gt === -1) { out.push(x.slice(lt)); break; }
    out.push(" "); i = gt + 1;
  }
  return out.join("");
}

/** Task-notification / agent-message prompts read as their summary (same rules as the UI's formatPromptText). */
export function promptSearchText(text: string): string {
  const t = text.trimStart();
  const tag = (name: string) => new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(t)?.[1]?.trim();
  const strip = (x: string) => stripTags(x).replace(/\s+/g, " ").trim();
  if (/^<task-notification/i.test(t)) {
    const status = tag("status"), summary = tag("summary");
    const head = status ? `Background task ${status}` : "Background task update";
    return summary ? `${head} — ${summary}` : head;
  }
  if (/^<agent-message/i.test(t)) { const b = strip(t); return b ? `Agent message — ${b}` : "Agent message"; }
  return text;
}

interface Matcher { find(text: string): Array<[number, number]> }

function plainMatcher(q: string): Matcher {
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  return {
    find(text) {
      const low = text.toLowerCase();
      const out: Array<[number, number]> = [];
      for (const t of tokens) {
        let i = low.indexOf(t);
        if (i < 0) return [];
        for (let n = 0; i >= 0 && n < 20; n++) { out.push([i, i + t.length]); i = low.indexOf(t, i + t.length); }
      }
      return mergeRanges(out);
    },
  };
}

function regexMatcher(re: RegExp): Matcher {
  return {
    find(text) {
      const out: Array<[number, number]> = [];
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        out.push([m.index, m.index + m[0].length]);
        if (out.length >= 20) break;
      }
      return out;
    },
  };
}

function mergeRanges(r: Array<[number, number]>): Array<[number, number]> {
  r.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [];
  for (const x of r) {
    const last = out[out.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else out.push([x[0], x[1]]);
  }
  return out;
}

export function makeSnippet(text: string, ranges: Array<[number, number]>, base: Omit<ArtifactSnippet, "text" | "ranges" | "clipStart" | "clipEnd">): ArtifactSnippet {
  const first = ranges[0] ?? [0, 0];
  const from = Math.max(0, first[0] - WINDOW), to = Math.min(text.length, first[1] + WINDOW);
  const win = ranges.filter(([a, e]) => a >= from && e <= to).map(([a, e]) => [a - from, e - from] as [number, number]);
  return { ...base, text: text.slice(from, to), ranges: win, clipStart: from > 0, clipEnd: to < text.length };
}

interface Ctx {
  row: ArtifactRow;
  sessions: SessionRecord[];
  prompts: Map<string, { sessionId: string; text: string }>;
  kinds: Set<string>;
  hasContent: boolean;
  latestTitle?: { ts: string; text: string };
  score: number;
  snippets: ArtifactSnippet[];
  bestContent?: { score: number; snippet: ArtifactSnippet };
}

/** Escape-free FTS5 query from the alphanumeric tokens of `q` (prefix match, all required), or null when there are none. */
function ftsQuery(q: string): { match: string; tokens: string[] } | null {
  const tokens = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12);
  if (!tokens || tokens.length === 0) return null;
  return { match: tokens.map((t) => `"${t}"*`).join(" AND "), tokens };
}

/**
 * Search artifacts by title, slug/url, project, session title, the prompts that produced their versions, and stored content
 * (visible HTML text of publish_version, new_text of edit_version, served file names of publish_files). Plain queries use
 * the FTS5 index (bm25 ranking, prefix tokens, all tokens required) for title/content rows and substring matching elsewhere;
 * regex queries scan stored rows under a time budget. An empty query lists every artifact in scope, newest first.
 */
export function searchArtifacts(opts: ArtifactSearchOptions): ArtifactSearchResult {
  const q = (opts.q ?? "").trim();
  const empty = (error: string): ArtifactSearchResult => ({ hits: [], total: 0, scopeArtifacts: 0, withContent: 0, mostRevised: [], mostExpensive: [], error });
  let matcher: Matcher | null = null;
  if (q) {
    if (opts.regex) {
      if (q.length > MAX_REGEX_LENGTH) return empty(`Regex too long (max ${MAX_REGEX_LENGTH} characters)`);
      if (NESTED_QUANTIFIER.test(q)) return empty("Regex rejected: nested quantifiers (e.g. (a+)+) can hang the search");
      try { matcher = regexMatcher(new RegExp(q, "gi")); } catch (e) { return empty(`Invalid regex: ${(e as Error).message}`); }
    } else matcher = plainMatcher(q);
  }
  const fields = new Set<ArtifactSearchField>(opts.fields && opts.fields.length ? opts.fields : ARTIFACT_SEARCH_FIELDS);
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 50;
  const deadline = Date.now() + (opts.budgetMs ?? REGEX_BUDGET_MS);

  const list = filterSessions(opts.sessions, { days: opts.days, project: opts.project, projectKey: opts.projectKey });
  const analytics = buildArtifactAnalytics(list);
  const bySlug = new Map<string, Ctx>(), byUrl = new Map<string, Ctx>();
  const ctxs: Ctx[] = analytics.artifacts.map((row) => {
    const c: Ctx = { row, sessions: [], prompts: new Map(), kinds: new Set(), hasContent: false, score: 0, snippets: [] };
    bySlug.set(row.slug, c);
    if (row.url) byUrl.set(row.url, c);
    return c;
  });
  const sessionIds = new Set<string>();
  for (const s of list) {
    sessionIds.add(s.sessionId);
    const promptText = new Map<string, string>();
    for (const e of s.meta.timeline ?? []) if (e.kind === "prompt" && e.promptId && e.text) promptText.set(e.promptId, e.text);
    for (const a of s.meta.artifacts ?? []) {
      const c = bySlug.get(a.slug) ?? (a.url ? byUrl.get(a.url) : undefined);
      if (!c) continue;
      bySlug.set(a.slug, c);
      if (a.url) byUrl.set(a.url, c);
      if (!c.sessions.includes(s)) c.sessions.push(s);
      for (const pid of a.promptIds) {
        const t = promptText.get(pid);
        if (t && !c.prompts.has(pid)) c.prompts.set(pid, { sessionId: s.sessionId, text: promptSearchText(t) });
      }
      for (const act of Object.keys(a.actions)) if (act === "publish" || act === "edit" || act === "create") c.kinds.add(act);
    }
  }
  const resolve = (slug: string, url: string | null) => bySlug.get(slug) ?? (url ? byUrl.get(url) : undefined);
  // Stored text: kinds and coverage per artifact, latest title by timestamp.
  const rowsSeen = new Set<Ctx>();
  for (const r of artifactTextMeta()) {
    if (!r.session_id || !sessionIds.has(r.session_id)) continue;
    const c = resolve(r.slug, r.url);
    if (!c) continue;
    if (!rowsSeen.has(c)) { rowsSeen.add(c); c.kinds = new Set(); }
    c.kinds.add(r.kind);
    if (r.field === "content" && (r.kind === "publish" || r.kind === "edit" || r.source === "disk")) c.hasContent = true;
    if (r.field === "title" && r.title && (!c.latestTitle || (r.ts ?? "") >= c.latestTitle.ts)) c.latestTitle = { ts: r.ts ?? "", text: r.title };
  }

  let pool = ctxs;
  if (opts.kind) pool = pool.filter((c) => c.kinds.has(opts.kind!));
  if (opts.hasContent) pool = pool.filter((c) => c.hasContent);
  const poolSet = new Set(pool);
  const titleOf = (c: Ctx) => c.latestTitle?.text ?? c.row.title;
  const primary = (c: Ctx) => c.row.bySession[0];

  let truncated = false;
  let matched: Ctx[];
  if (!matcher) {
    matched = pool;
  } else {
    const add = (c: Ctx, score: number, sn: ArtifactSnippet) => { c.score += score; if (c.snippets.length < MAX_SNIPPETS) c.snippets.push(sn); };
    for (const c of pool) {
      if (fields.has("title")) {
        const t = titleOf(c);
        const r = t ? matcher.find(t) : [];
        if (t && r.length) add(c, 10, makeSnippet(t, r, { field: "title" }));
      }
      if (fields.has("meta")) {
        const bits: Array<[string, ArtifactSnippet["field"]]> = [[c.row.slug, "slug"]];
        if (c.row.url) bits.push([c.row.url, "slug"]);
        for (const s of c.sessions) { bits.push([s.projectName, "project"]); if (s.meta.aiTitle) bits.push([s.meta.aiTitle, "session"]); }
        const seen = new Set<string>();
        for (const [t, f] of bits) {
          if (seen.has(t)) continue;
          seen.add(t);
          const r = matcher.find(t);
          if (r.length) add(c, f === "slug" ? 5 : 2, makeSnippet(t, r, { field: f, sessionId: f === "slug" ? undefined : c.sessions.find((s) => s.projectName === t || s.meta.aiTitle === t)?.sessionId }));
        }
      }
      if (fields.has("prompts")) {
        let n = 0;
        for (const [pid, p] of c.prompts) {
          const r = matcher.find(p.text);
          if (r.length) { add(c, n === 0 ? 3 : 0.5, makeSnippet(p.text, r, { field: "prompt", sessionId: p.sessionId, promptId: pid })); n++; }
        }
      }
    }
    // Stored rows (title history + content).
    const want = (["title", "content"] as const).filter((f) => fields.has(f));
    const consider = (r: ArtifactTextDbRow, rank: number, ranges: Array<[number, number]>) => {
      if (!r.session_id || !sessionIds.has(r.session_id)) return;
      const c = resolve(r.slug, r.url);
      if (!c || !poolSet.has(c)) return;
      const sn = makeSnippet(r.text, ranges, { field: r.field === "title" ? "title" : "content", version: r.version ?? undefined, ts: r.ts ?? undefined, kind: r.kind, sessionId: r.session_id, promptId: r.prompt_id ?? undefined, ...(r.source === "disk" && r.file_mtime ? { file: r.file ?? undefined, disk: { mtime: r.file_mtime, newer: !!r.ts && r.file_mtime > r.ts } } : null) });
      if (r.field === "title") {
        // The latest title is already scored above; history titles add a smaller boost and one snippet.
        if (!c.snippets.some((x) => x.field === "title" && x.text === sn.text)) { c.score += 6; if (c.snippets.length < MAX_SNIPPETS) c.snippets.push(sn); }
        return;
      }
      const sc = 1 + Math.min(5, Math.max(0, -rank));
      if (!c.bestContent || sc > c.bestContent.score) c.bestContent = { score: sc, snippet: sn };
    };
    const fts = !opts.regex ? ftsQuery(q) : null;
    for (const f of want) {
      if (fts) {
        let rows: Array<ArtifactTextDbRow & { rank: number }> = [];
        try { rows = ftsArtifactText(fts.match, f, FTS_LIMIT); } catch { rows = []; }
        const low = fts.tokens.map((t) => t.toLowerCase());
        for (const r of rows) {
          const text = r.text.toLowerCase();
          const ranges: Array<[number, number]> = [];
          for (const t of low) { let i = text.indexOf(t); for (let n = 0; i >= 0 && n < 20; n++) { ranges.push([i, i + t.length]); i = text.indexOf(t, i + t.length); } }
          if (ranges.length) consider(r, r.rank, mergeRanges(ranges));
        }
      } else {
        // Regex or punctuation-only query: scan stored rows under the time budget.
        let n = 0;
        for (const r of iterArtifactText(f)) {
          if ((++n & 63) === 0 && Date.now() > deadline) { truncated = true; break; }
          const ranges = matcher.find(r.text);
          if (ranges.length) consider(r, 0, ranges);
        }
      }
    }
    for (const c of pool) if (c.bestContent) { c.score += c.bestContent.score; if (c.snippets.length < MAX_SNIPPETS) c.snippets.push(c.bestContent.snippet); }
    const order = { title: 0, content: 1, prompt: 2, slug: 3, project: 4, session: 5 } as const;
    for (const c of pool) c.snippets.sort((a, b) => order[a.field] - order[b.field]);
    matched = pool.filter((c) => c.score > 0).sort((a, b) => b.score - a.score || b.row.lastTs.localeCompare(a.row.lastTs));
  }
  if (!matcher) matched = [...pool].sort((a, b) => b.row.lastTs.localeCompare(a.row.lastTs));

  const rail = (c: Ctx): ArtifactRailRow => ({ slug: c.row.slug, title: titleOf(c), url: c.row.url, versions: c.row.versions, cost: c.row.cost, primarySessionId: primary(c)?.sessionId ?? "" });
  const toHit = (c: Ctx): ArtifactSearchHit => {
    const p = primary(c);
    return {
      slug: c.row.slug, title: titleOf(c), url: c.row.url, projectKey: p?.projectKey ?? "", projectName: p?.projectName ?? "",
      projectNames: [...new Set(c.row.bySession.map((x) => x.projectName))], sessions: c.row.sessions,
      sessionIds: c.row.bySession.map((x) => x.sessionId), primarySessionId: p?.sessionId ?? "", versions: c.row.versions,
      firstTs: c.row.firstTs, lastTs: c.row.lastTs, cost: c.row.cost, kinds: [...c.kinds].sort(), hasContent: c.hasContent,
      score: Math.round(c.score * 100) / 100, snippets: c.snippets,
    };
  };
  return {
    hits: matched.slice(0, limit).map(toHit), total: matched.length, scopeArtifacts: ctxs.length,
    withContent: ctxs.filter((c) => c.hasContent).length,
    mostRevised: [...matched].sort((a, b) => b.row.versions - a.row.versions || b.row.cost - a.row.cost).slice(0, 5).filter((c) => c.row.versions > 0).map(rail),
    mostExpensive: [...matched].sort((a, b) => b.row.cost - a.row.cost).slice(0, 5).filter((c) => c.row.cost > 0).map(rail),
    ...(truncated ? { truncated } : null),
  };
}
