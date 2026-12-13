import { NextRequest, NextResponse } from "next/server";
import { reconcileSession, DEFAULT_DRIFT_THRESHOLD_PCT } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const result = await ensureLoaded();
    const session = result.sessions.get(id);
    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    return NextResponse.json({
      ...session,
      subagents: result.subagents.filter((s) => s.sessionId === id),
      reconciliation: reconcileSession(session),
      driftThresholdPct: DEFAULT_DRIFT_THRESHOLD_PCT,
    });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
