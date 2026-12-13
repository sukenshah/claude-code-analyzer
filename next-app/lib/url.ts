/** Return the URL only when it is http(s); otherwise undefined, so it is never rendered as an href. */
export function safeHref(u: string | undefined | null): string | undefined {
  if (!u) return undefined;
  try {
    const p = new URL(u).protocol;
    return p === "https:" || p === "http:" ? u : undefined;
  } catch {
    return undefined;
  }
}
