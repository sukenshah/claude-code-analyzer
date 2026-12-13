import { NextResponse } from "next/server";
import { searchPrompts } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";

export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const q = sp.get("q") ?? "";
    const days = Number(sp.get("days") ?? 0) || 0;
    const limit = Math.min(Number(sp.get("limit") ?? 100) || 100, 500);
    const result = await ensureLoaded();
    const r = searchPrompts(q, {
      project: sp.get("project") || undefined, days, limit, regex: sp.get("regex") === "1" || sp.get("regex") === "true",
      sessions: result.sessions.values(),
    });
    if (r.error) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
