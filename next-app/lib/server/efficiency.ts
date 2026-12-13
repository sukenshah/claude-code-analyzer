import { buildEfficiencyInsights, buildCodeChurn, buildApiRequestStats } from "@claude-analyzer/analyzer";
import type { EfficiencyInsights, CodeChurn, ApiRequestStats } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "./cache";

export async function buildEfficiencyReport(): Promise<EfficiencyInsights & { codeChurn: CodeChurn; apiRequests: ApiRequestStats }> {
  const analysis = await ensureLoaded();
  return {
    ...buildEfficiencyInsights(analysis.allTurns, analysis.sessions.values()),
    codeChurn: buildCodeChurn(analysis.sessions.values(), { limit: 15 }),
    apiRequests: buildApiRequestStats(analysis.sessions.values()),
  };
}
