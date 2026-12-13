import { NextRequest, NextResponse } from "next/server";
import type { SessionDaily } from "@/lib/types";
import { ensureLoaded } from "@/lib/server/cache";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ key: string }> }
) {
  try {
    const { key } = await params;
    const result = await ensureLoaded();
    const project = result.projects.get(key);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    const sessions = project.sessions.map((s) => {
      // Per-UTC-day usage so the UI can clip a session to a date range (matches clipSessions).
      const daily: Record<string, SessionDaily> = {};
      for (const t of s.turns) {
        const d = (daily[t.timestamp.slice(0, 10)] ??= { cost: 0, input: 0, output: 0, cacheCreate: 0, cacheRead: 0 });
        d.cost += t.cost.totalCost;
        d.input += t.usage.input_tokens;
        d.output += t.usage.output_tokens;
        d.cacheCreate += t.usage.cache_creation_input_tokens;
        d.cacheRead += t.usage.cache_read_input_tokens;
      }
      return {
      sessionId: s.sessionId,
      projectKey: s.projectKey,
      projectName: s.projectName,
      firstTimestamp: s.firstTimestamp,
      lastTimestamp: s.lastTimestamp,
      turnCount: s.turns.length,
      totals: s.totals,
      totalCost: s.totalCost,
      hasSubagents: s.hasSubagents,
      subagentCount: s.subagentCount,
      meta: s.meta,
      daily,
    };
    });
    return NextResponse.json({ ...project, sessions });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
