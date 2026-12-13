// Searchable text extracted from artifact tool calls (kept in the cache db's artifact_text table, never in SessionMeta).

export type ArtifactTextKind = "publish" | "edit" | "files" | "create";
export type ArtifactTextField = "title" | "content";

/** One searchable text piece of an artifact version, as produced from a tool call input. */
export interface ArtifactTextPiece {
  kind: ArtifactTextKind;
  field: ArtifactTextField;
  text: string;
}

/** A piece joined to its artifact/version/prompt by the parser (session id and source file are added by the cache). */
export interface ArtifactTextRow extends ArtifactTextPiece {
  slug: string;
  url?: string;
  version?: string;
  ts: string;
  promptId: string | null;
  /** "disk": text read from a published file that still exists locally (publish_files); `file` is its served name, `mtime` its modification time. */
  source?: "disk";
  file?: string;
  mtime?: string;
}

/** Cap on stored text per version (chars). */
export const MAX_ARTIFACT_TEXT_CHARS = 200_000;
/** Cap on rows kept per parsed file. */
export const MAX_ARTIFACT_TEXT_ROWS = 2000;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®", hellip: "…", mdash: "—", ndash: "–",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", middot: "·", rarr: "→", larr: "←", times: "×", euro: "€",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code < 1 || code > 0x10ffff) return " ";
      try { return String.fromCodePoint(code); } catch { return " "; }
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}

const BLOCK_TAG_NAMES = new Set(["p", "div", "br", "li", "ul", "ol", "tr", "td", "th", "table", "section", "article", "header", "footer", "nav", "main", "aside", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "hr", "form", "figure", "figcaption", "dt", "dd"]);
const RAW_TEXT_TAGS = ["script", "style", "noscript", "template", "svg", "head"];
const isNameChar = (c: string | undefined) => c !== undefined && /[a-z0-9_-]/.test(c);

/**
 * Visible text of an HTML document: drops script/style/comments/head metadata (keeping <title>), strips tags,
 * decodes entities, collapses whitespace. A single forward scan with indexOf: linear in the input, so crafted
 * files (e.g. thousands of unclosed `<!--`) cannot make it backtrack.
 */
export function htmlToText(html: string, cap = MAX_ARTIFACT_TEXT_CHARS): string {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) { out.push(html.slice(i)); break; }
    out.push(html.slice(i, lt));
    if (lower.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end === -1) break; // unterminated comment hides the rest, as in browsers
      out.push(" "); i = end + 3; continue;
    }
    const raw = RAW_TEXT_TAGS.find((t) => lower.startsWith(t, lt + 1) && !isNameChar(lower[lt + 1 + t.length]));
    if (raw) {
      const close = lower.indexOf(`</${raw}`, lt + 1 + raw.length);
      const gt = close === -1 ? -1 : html.indexOf(">", close);
      if (gt === -1) {
        if (raw === "script" || raw === "style") break; // unterminated script/style: drop the rest
      } else {
        if (raw === "head") {
          const t0 = lower.indexOf("<title", lt);
          const t1 = t0 === -1 || t0 > close ? -1 : html.indexOf(">", t0);
          const t2 = t1 === -1 ? -1 : lower.indexOf("</title", t1);
          out.push(t2 !== -1 && t2 <= close ? html.slice(t1 + 1, t2) : " ");
        } else out.push(" ");
        i = gt + 1; continue;
      }
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) { out.push(html.slice(lt)); break; } // a lone "<" is text
    let n = lt + 1;
    if (html[n] === "/") n++;
    let e = n;
    while (isNameChar(lower[e])) e++;
    out.push(BLOCK_TAG_NAMES.has(lower.slice(n, e)) ? " " : "");
    i = gt + 1;
  }
  const s = decodeEntities(out.join("")).replace(/\s+/g, " ").trim();
  return s.length > cap ? s.slice(0, cap) : s;
}

const cap = (s: string) => (s.length > MAX_ARTIFACT_TEXT_CHARS ? s.slice(0, MAX_ARTIFACT_TEXT_CHARS) : s);

/** Searchable pieces of one `mcp__claude-artifacts__*` call. publish_version: title + visible HTML text; edit_version: title + the new_text pieces; publish_files: served file names (`as`) only (file content is not in the log); create_from_type: title. */
export function artifactTextPieces(toolName: string, input: Record<string, unknown>): ArtifactTextPiece[] {
  const out: ArtifactTextPiece[] = [];
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const kind: ArtifactTextKind | undefined =
    toolName === "mcp__claude-artifacts__publish_version" ? "publish"
    : toolName === "mcp__claude-artifacts__edit_version" ? "edit"
    : toolName === "mcp__claude-artifacts__publish_files" ? "files"
    : toolName === "mcp__claude-artifacts__create_from_type" ? "create" : undefined;
  if (!kind) return out;
  if (title) out.push({ kind, field: "title", text: title.slice(0, 500) });
  if (kind === "publish" && typeof input.content === "string") {
    const t = htmlToText(input.content);
    if (t) out.push({ kind, field: "content", text: t });
  } else if (kind === "edit" && Array.isArray(input.edits)) {
    const parts: string[] = [];
    for (const e of input.edits) {
      const n = (e as { new_text?: unknown } | null)?.new_text;
      if (typeof n === "string" && n.trim()) parts.push(n.includes("<") ? htmlToText(n) || n : n);
    }
    const t = cap(parts.join("\n").trim());
    if (t) out.push({ kind, field: "content", text: t });
  } else if (kind === "files" && Array.isArray(input.files)) {
    const names: string[] = [];
    for (const f of input.files) {
      const a = (f as { as?: unknown } | null)?.as;
      if (typeof a === "string" && a) names.push(a);
    }
    if (names.length) out.push({ kind, field: "content", text: cap(names.join("\n")) });
  }
  return out;
}

/** Local files named by a publish_files input (`files[].path` absolute, `files[].as` served name), the only paths ever read from disk. */
export function artifactDiskFiles(toolName: string, input: Record<string, unknown>): Array<{ as: string; path: string }> {
  if (toolName !== "mcp__claude-artifacts__publish_files" || !Array.isArray(input.files)) return [];
  const out: Array<{ as: string; path: string }> = [];
  for (const f of input.files.slice(0, 100)) {
    const p = (f as { path?: unknown } | null)?.path, a = (f as { as?: unknown } | null)?.as;
    if (typeof p === "string" && p.startsWith("/")) out.push({ as: typeof a === "string" && a ? a : p.split("/").pop() ?? p, path: p });
  }
  return out;
}
