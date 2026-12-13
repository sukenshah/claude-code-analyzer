import { marked } from "marked";
import DOMPurify from "isomorphic-dompurify";

/** Convert untrusted markdown to sanitised HTML (no scripts, event handlers or javascript: URLs). */
export function renderMarkdown(md: string): string {
  const raw = marked.parse(md, { async: false }) as string;
  return DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } });
}
