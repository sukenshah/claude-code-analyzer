import type { NextRequest } from "next/server";

/** `?days=N&project=<key>` from an API request, in the shape the analyzer's build* functions accept. */
export function scopeFromRequest(req: NextRequest): { days?: number; project?: string } {
  const p = req.nextUrl.searchParams;
  const d = Number(p.get("days"));
  const project = p.get("project") || undefined;
  return { ...(Number.isFinite(d) && d > 0 ? { days: Math.floor(d) } : null), ...(project ? { project } : null) };
}
