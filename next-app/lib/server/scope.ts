import type { NextRequest } from "next/server";

/** `?days=N&project=<key>` from an API request. The UI's project filter is an exact project key. */
export function scopeFromRequest(req: NextRequest): { days?: number; projectKey?: string } {
  const p = req.nextUrl.searchParams;
  const d = Number(p.get("days"));
  const projectKey = p.get("project") || undefined;
  return { ...(Number.isFinite(d) && d > 0 ? { days: Math.floor(d) } : null), ...(projectKey ? { projectKey } : null) };
}
