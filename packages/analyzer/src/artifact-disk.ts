import { lstat, readFile } from "fs/promises";
import { isAbsolute, extname } from "path";
import { htmlToText, MAX_ARTIFACT_TEXT_CHARS } from "./artifact-text.js";

/** Extensions of published files whose text is indexed from disk. */
export const DISK_TEXT_EXTS = new Set([".html", ".htm", ".md", ".txt", ".css", ".js", ".json", ".svg", ".csv"]);
export const MAX_DISK_FILE_BYTES = 512 * 1024;
/** Total bytes read from disk per scan, and per parsed JSONL file. */
export const MAX_DISK_BYTES_PER_SCAN = 50 * 1024 * 1024;
export const MAX_DISK_BYTES_PER_PARSE = 8 * 1024 * 1024;

let scanBytes = 0;
/** Call at the start of each scan so the per-scan byte budget starts fresh. */
export function resetDiskBudget(): void { scanBytes = 0; }

export function diskIndexEnabled(): boolean { return process.env.CLAUDE_ANALYZER_ARTIFACT_DISK !== "0"; }

export interface DiskFileText { text: string; mtime: string }

/**
 * Text of a published file that still exists on disk. Only for paths taken from a publish_files input: absolute, regular file
 * (lstat; symlinks skipped), allow-listed text extension, <= 512 KB, no NUL bytes. Returns null on any failure or exhausted
 * budget. `parseBudget.left` is the remaining byte budget of the JSONL file being parsed.
 */
export async function readArtifactDiskFile(path: string, parseBudget: { left: number }): Promise<DiskFileText | null> {
  try {
    if (!isAbsolute(path)) return null;
    const ext = extname(path).toLowerCase();
    if (!DISK_TEXT_EXTS.has(ext)) return null;
    const st = await lstat(path);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_DISK_FILE_BYTES) return null;
    if (st.size > parseBudget.left || scanBytes + st.size > MAX_DISK_BYTES_PER_SCAN) return null;
    parseBudget.left -= st.size;
    scanBytes += st.size;
    const buf = await readFile(path);
    if (buf.includes(0)) return null;
    let text = buf.toString("utf8");
    text = ext === ".html" || ext === ".htm" || ext === ".svg" ? htmlToText(text) : text.replace(/\s+/g, " ").trim().slice(0, MAX_ARTIFACT_TEXT_CHARS);
    if (!text) return null;
    return { text, mtime: st.mtime.toISOString() };
  } catch { return null; }
}
