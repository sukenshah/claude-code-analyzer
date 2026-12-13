import { NextResponse } from "next/server";
import { getActiveSessions, getLiveSessionView } from "@claude-analyzer/analyzer";

export async function GET() {
  try {
    const now = Date.now();
    const live = await getLiveSessionView();
    if (live.length > 0) {
      // Registry is authoritative: pid liveness + busy/idle status; cost joined from JSONL by sessionId.
      return NextResponse.json(live.map(({ entry, state, session: s }) => {
        const lastMs = Math.max(entry.updatedAt, s?.lastModifiedMs ?? 0, entry.startedAt);
        return {
          sessionId: entry.sessionId,
          projectKey: s?.projectKey ?? entry.cwdKey,
          projectName: s?.projectName ?? entry.cwdKey.split("-").filter(Boolean).pop() ?? "",
          aiTitle: s?.meta.aiTitle ?? null,
          turnCount: s ? s.turns.filter((t) => !t.isSubagent).length : 0,
          totalCost: s?.totalCost ?? 0,
          totals: s?.totals ?? { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
          lastTimestamp: s?.lastTimestamp ?? "",
          lastModifiedMs: lastMs,
          secondsAgo: Math.max(0, Math.floor((now - lastMs) / 1000)),
          gitBranch: s?.meta.gitBranch ?? null,
          entrypoint: s?.meta.entrypoint ?? (entry.entrypoint || null),
          state,
          pid: entry.pid,
          source: "registry",
        };
      }));
    }
    const sessions = await getActiveSessions();
    return NextResponse.json(sessions.map((s) => ({
      sessionId: s.sessionId,
      projectKey: s.projectKey,
      projectName: s.projectName,
      aiTitle: s.meta.aiTitle,
      turnCount: s.turns.filter((t) => !t.isSubagent).length,
      totalCost: s.totalCost,
      totals: s.totals,
      lastTimestamp: s.lastTimestamp,
      lastModifiedMs: s.lastModifiedMs,
      secondsAgo: Math.floor((now - s.lastModifiedMs) / 1000),
      gitBranch: s.meta.gitBranch,
      entrypoint: s.meta.entrypoint,
      state: "active",
      source: "mtime",
    })));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
