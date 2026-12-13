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

const BLOCK_TAGS = /<\/?(?:p|div|br|li|ul|ol|tr|td|th|table|section|article|header|footer|nav|main|aside|h[1-6]|pre|blockquote|hr|form|figure|figcaption|dt|dd)\b[^>]*>/gi;

/** Visible text of an HTML document: drops script/style/comments/head metadata, strips tags, decodes entities, collapses whitespace. */
export function htmlToText(html: string, cap = MAX_ARTIFACT_TEXT_CHARS): string {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, (m, tag: string) => (tag.toLowerCase() === "head" ? (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(m)?.[1] ?? " ") : " "))
    .replace(/<(script|style)\b[\s\S]*$/i, " ");
  s = s.replace(BLOCK_TAGS, " ").replace(/<[^>]*>/g, "");
  s = decodeEntities(s).replace(/\s+/g, " ").trim();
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
