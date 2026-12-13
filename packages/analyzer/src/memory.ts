import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { dirname, join, relative, resolve } from "path";
import { CHARS_PER_TOKEN } from "./claude-md.js";

// Claude Code auto-memory: projects/<key>/memory/*.md topic files with YAML frontmatter,
// indexed by MEMORY.md (in memory/ or, in older layouts, the project dir itself).

export interface MemoryEntry {
  fileName: string;
  slug: string;
  name: string;
  description: string | null;
  // feedback | project | user | reference | ... — read from metadata.type or top-level type.
  type: string | null;
  originSessionId: string | null;
  // Frontmatter `modified`, else file mtime (ISO).
  modified: string;
  sizeBytes: number;
  estimatedTokens: number;
  body: string;
  // Unique [[link]] targets in the order first seen.
  links: string[];
  deadLinks: string[];
  // Slugs of memories that link here.
  linkedFrom: string[];
  inIndex: boolean;
}

export interface MemoryIndexEntry {
  title: string;
  target: string;
  hook: string | null;
  // Slug of the memory the entry points to, or null if the file does not exist.
  resolved: string | null;
}

export interface MemoryIndex {
  relativePath: string;
  content: string;
  sizeBytes: number;
  estimatedTokens: number;
  entries: MemoryIndexEntry[];
}

export interface ProjectMemoryReport {
  exists: boolean;
  indexes: MemoryIndex[];
  memories: MemoryEntry[];
  byType: Record<string, number>;
  totalTokens: number;
  issues: {
    deadLinks: Array<{ from: string; target: string }>;
    orphans: string[];
    brokenIndexEntries: Array<{ index: string; target: string }>;
  };
}

type FrontmatterValue = string | Record<string, string>;

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SKIP = "\u0000skip";

/** Minimal frontmatter reader for the flat / one-level-nested YAML Claude Code writes. */
export function parseFrontmatter(text: string): { data: Record<string, FrontmatterValue>; body: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { data: {}, body: text };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end === -1) return { data: {}, body: text };

  // Null-prototype objects: keys from a file can never reach Object.prototype.
  const data: Record<string, FrontmatterValue> = Object.create(null);
  let parent: string | null = null;
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const m = /^(\s*)([^:\s][^:]*):\s?(.*)$/.exec(line);
    if (!m) continue;
    const [, indent, key, rawValue] = m;
    if (UNSAFE_KEYS.has(key!.trim())) { if (!indent) parent = SKIP; continue; } // never let a memory file touch Object.prototype
    const value = unquote(rawValue!.trim());
    if (indent && parent === SKIP) continue; // children of a skipped key
    if (indent && parent) {
      (data[parent] as Record<string, string>)[key!.trim()] = value;
    } else if (!value) {
      parent = key!.trim();
      data[parent] = Object.create(null) as Record<string, string>;
    } else {
      parent = null;
      data[key!.trim()] = value;
    }
  }
  return { data, body: lines.slice(end + 1).join("\n") };
}

function unquote(v: string): string {
  return v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) ? v.slice(1, -1) : v;
}

function str(v: FrontmatterValue | undefined): string | null {
  return typeof v === "string" && v ? v : null;
}

function tokens(s: string): number {
  return Math.round(s.length / CHARS_PER_TOKEN);
}

const LINK_RE = /\[\[([^\]\n]+)\]\]/g;
const INDEX_ENTRY_RE = /^\s*[-*]\s*\[([^\]]+)\]\(([^)]+)\)\s*(?:[—–-]+\s*(.*))?$/;

export function readProjectMemory(projectDir: string): ProjectMemoryReport {
  const memoryDir = join(projectDir, "memory");
  const empty: ProjectMemoryReport = {
    exists: false, indexes: [], memories: [], byType: {}, totalTokens: 0,
    issues: { deadLinks: [], orphans: [], brokenIndexEntries: [] },
  };
  if (!existsSync(memoryDir)) return empty;

  const memories: MemoryEntry[] = [];
  let files: string[] = [];
  try { files = readdirSync(memoryDir).filter((f) => f.endsWith(".md") && f !== "MEMORY.md").sort(); } catch { /* unreadable */ }
  for (const fileName of files) {
    const path = join(memoryDir, fileName);
    let raw: string;
    let stat;
    try { raw = readFileSync(path, "utf-8"); stat = statSync(path); } catch { continue; }
    const { data, body } = parseFrontmatter(raw);
    const meta = typeof data.metadata === "object" ? data.metadata : {};
    const slug = fileName.replace(/\.md$/, "");
    memories.push({
      fileName,
      slug,
      name: str(data.name) ?? slug,
      description: str(data.description),
      type: str(meta.type) ?? str(data.type),
      originSessionId: str(meta.originSessionId) ?? str(data.originSessionId),
      modified: str(meta.modified) ?? str(data.modified) ?? stat.mtime.toISOString(),
      sizeBytes: stat.size,
      estimatedTokens: tokens(raw),
      body,
      links: [...new Set([...body.matchAll(LINK_RE)].map((m) => m[1]!.trim()))],
      deadLinks: [],
      linkedFrom: [],
      inIndex: false,
    });
  }

  // [[target]] may name a memory by slug (file name) or by its frontmatter name.
  const bySlug = new Map(memories.map((m) => [m.slug, m]));
  const byName = new Map(memories.map((m) => [m.name, m]));
  const resolveLink = (t: string) => bySlug.get(t) ?? byName.get(t) ?? null;
  for (const m of memories) {
    for (const t of m.links) {
      const target = resolveLink(t);
      if (!target) m.deadLinks.push(t);
      else if (target !== m && !target.linkedFrom.includes(m.slug)) target.linkedFrom.push(m.slug);
    }
  }

  const indexes: MemoryIndex[] = [];
  for (const indexPath of [join(projectDir, "MEMORY.md"), join(memoryDir, "MEMORY.md")]) {
    if (!existsSync(indexPath)) continue;
    let content: string;
    try { content = readFileSync(indexPath, "utf-8"); } catch { continue; }
    const entries: MemoryIndexEntry[] = [];
    for (const line of content.split(/\r?\n/)) {
      const m = INDEX_ENTRY_RE.exec(line);
      if (!m) continue;
      const target = m[2]!.trim();
      // Index files also link to source files; only markdown targets are memory entries.
      if (!/\.md$/i.test(target.split("#")[0]!)) continue;
      const abs = resolve(dirname(indexPath), target);
      const hit = dirname(abs) === resolve(memoryDir) ? bySlug.get(relative(memoryDir, abs).replace(/\.md$/, "")) : undefined;
      if (hit) hit.inIndex = true;
      entries.push({ title: m[1]!.trim(), target, hook: m[3]?.trim() || null, resolved: hit?.slug ?? null });
    }
    indexes.push({
      relativePath: relative(projectDir, indexPath),
      content,
      sizeBytes: Buffer.byteLength(content),
      estimatedTokens: tokens(content),
      entries,
    });
  }

  const byType: Record<string, number> = {};
  for (const m of memories) byType[m.type ?? "untyped"] = (byType[m.type ?? "untyped"] ?? 0) + 1;

  return {
    exists: true,
    indexes,
    memories,
    byType,
    totalTokens: memories.reduce((a, m) => a + m.estimatedTokens, 0),
    issues: {
      deadLinks: memories.flatMap((m) => m.deadLinks.map((target) => ({ from: m.slug, target }))),
      orphans: memories.filter((m) => !m.inIndex).map((m) => m.slug),
      brokenIndexEntries: indexes.flatMap((i) => i.entries.filter((e) => !e.resolved).map((e) => ({ index: i.relativePath, target: e.target }))),
    },
  };
}
