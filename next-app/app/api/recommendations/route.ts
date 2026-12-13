import { NextRequest, NextResponse } from "next/server";
import { buildRecommendations, clipSessions } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";
import { scopeFromRequest } from "@/lib/server/scope";

export async function GET(request: NextRequest) {
  try {
    const result = await ensureLoaded();
    const scope = scopeFromRequest(request);
    return NextResponse.json(buildRecommendations(clipSessions(result.sessions.values(), scope), { days: scope.days, subagents: result.subagents }));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
