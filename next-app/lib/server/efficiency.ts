import { buildEfficiencyInsights, buildCodeChurn, buildApiRequestStats, clipSessions } from "@claude-analyzer/analyzer";
import type { EfficiencyInsights, CodeChurn, ApiRequestStats } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "./cache";

/*/** Efficiency bundle. With days/projectKey, sessions are clipped to the window (only in-window turns count). */
export async function buildEfficiencyReport(
  opts: { days?: number; projectKey?: string } = {},
): Promise<EfficiencyInsights & { codeChurn: CodeChurn; apiRequests: ApiRequestStats }> {
  const analysis = await ensureLoaded();
  const sessions = clipSessions(analysis.sessions.values(), opts);
  const turns = sessions.flatMap((s) => s.turns);
  return {
    ...buildEfficiencyInsights(turns, sessions),
    codeChurn: buildCodeChurn(sessions, { limit: 15 }),
    apiRequests: buildApiRequestStats(sessions),
  };
}
