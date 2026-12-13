import { buildEfficiencyInsights, buildCodeChurn, buildApiRequestStats, filterSessions } from "@claude-analyzer/analyzer";
import type { EfficiencyInsights, CodeChurn, ApiRequestStats } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "./cache";

/** Efficiency bundle. With days/project, only sessions matching filterSessions (and their turns) are included. */
export async function buildEfficiencyReport(
  opts: { days?: number; project?: string } = {},
): Promise<EfficiencyInsights & { codeChurn: CodeChurn; apiRequests: ApiRequestStats }> {
  const analysis = await ensureLoaded();
  const scoped = opts.days || opts.project;
  const sessions = scoped ? filterSessions(analysis.sessions.values(), opts) : [...analysis.sessions.values()];
  let turns = analysis.allTurns;
  if (scoped) {
    const ids = new Set(sessions.map((s) => s.sessionId));
    turns = turns.filter((t) => ids.has(t.sessionId));
  }
  return {
    ...buildEfficiencyInsights(turns, sessions),
    codeChurn: buildCodeChurn(sessions, { limit: 15 }),
    apiRequests: buildApiRequestStats(sessions),
  };
}
