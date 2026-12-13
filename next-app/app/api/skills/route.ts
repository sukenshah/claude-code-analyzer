import { NextRequest, NextResponse } from "next/server";
import { buildSkillAnalytics, clipSessions } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";
import { scopeFromRequest } from "@/lib/server/scope";

export async function GET(request: NextRequest) {
  try {
    const result = await ensureLoaded();
    return NextResponse.json(buildSkillAnalytics(clipSessions(result.sessions.values(), scopeFromRequest(request))));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
