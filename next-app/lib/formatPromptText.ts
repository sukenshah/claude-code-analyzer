/** Turn raw system-injected prompt text (task notifications, agent messages) into a readable line. Never returns raw tags for these. */

function tag(text: string, name: string): string | undefined {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(text);
  const v = m?.[1]?.trim();
  return v ? v : undefined;
}

function strip(text: string): string {
  return text.replace(/<\/?[a-z][a-z0-9_-]*[^>]*>/gi, " ").replace(/\s+/g, " ").trim();
}

export function formatPromptText(text: string | undefined | null): string {
  if (!text) return "";
  const t = text.trimStart();
  if (/^<task-notification/i.test(t)) {
    const status = tag(t, "status");
    const summary = tag(t, "summary");
    const head = status ? `Background task ${status}` : "Background task update";
    return summary ? `${head} — ${summary}` : head;
  }
  if (/^<agent-message/i.test(t)) {
    const body = strip(t);
    return body ? `Agent message — ${body}` : "Agent message";
  }
  return text;
}

/** True when formatPromptText changes the text (so match ranges into the raw text no longer apply). */
export function isReformatted(text: string): boolean {
  return formatPromptText(text) !== text;
}
