"use client";

import { Card, EmptyState, Grid, KpiCard, KpiRow, PageHeader, Tabs, useActiveTab, type TabDef } from "@/components/ui";
import type { Recommendation, CostReconciliation as Reconciliation, SkillAnalytics as Skills, ArtifactAnalytics as Artifacts } from "@claude-analyzer/analyzer";
import type { GlobalSummary } from "@/lib/types";
import { withFilters } from "@/hooks/useFilters";
import { useApi } from "@/hooks/useRefresh";
import { useProjects } from "@/hooks/useProjects";
import { useAllSessions } from "@/hooks/useSessions";
import { CostReconciliation } from "../CostReconciliation";
import { SkillAnalytics } from "../SkillAnalytics";
import { ArtifactAnalytics } from "../ArtifactAnalytics";
import { useEfficiency } from "./useEfficiency";
import { kv, ks } from "./kpi";
import { fmtCost, fmtDelta, fmtPct, fmtTokens } from "./shared";
import { ModelCostSimulator } from "./ModelCostSimulator";
import { SpendTrend } from "./SpendTrend";
import { ProjectsTable } from "./ProjectsTable";
import { SpendByOrigin } from "./SpendByOrigin";
import { SpendByEffort } from "./SpendByEffort";
import { CostPerPrompt } from "./CostPerPrompt";
import { ExpensiveSessions } from "./ExpensiveSessions";
import { ReconciliationSummary } from "./ReconciliationSummary";
import { CacheMissWaste } from "./CacheMissWaste";
import { ThinkingDrops } from "./ThinkingDrops";
import { EphemeralTtl } from "./EphemeralTtl";
import { ModelSwitching } from "./ModelSwitching";
import { Recommendations } from "./Recommendations";

const TABS: TabDef[] = [
  { id: "recommendations", label: "Recommendations" },
  { id: "overview", label: "Overview" },
  { id: "prompts", label: "Prompts" },
  { id: "cache", label: "Cache economics" },
  { id: "reconciliation", label: "Reconciliation" },
  { id: "skills", label: "Skills & artifacts" },
];

/** /spend: where the money goes. One fetch per endpoint, shared by every tab. */
export function SpendReport() {
  const tab = useActiveTab(TABS);
  const { filters: f, data: eff, error: effErr } = useEfficiency();
  const summary = useApi<GlobalSummary>("/api/summary");
  const projects = useProjects();
  const recon = useApi<Reconciliation>("/api/reconciliation");
  const skills = useApi<Skills>(withFilters("/api/skills", f.query));
  const artifacts = useApi<Artifacts>("/api/artifacts");
  const recs = useApi<Recommendation[]>(withFilters("/api/recommendations", f.query));
  const { sessions, error: sessErr } = useAllSessions({ days: f.days, project: f.project });

  const total = eff ? eff.subagentShare.mainCost + eff.subagentShare.subagentCost : null;
  const drift = recon.data && recon.data.sessionsCompared > 0 ? recon.data : null;
  const driftWarn = drift && Math.abs(drift.deltaPct) > drift.driftThresholdPct;

  return (
    <>
      <PageHeader title="Spend" subtitle="Models, prompts, cache economics, reconciliation and skills. Some cards cover all time." />
      <Tabs tabs={TABS} aria-label="Spend sections" />

      {tab === "recommendations" && (
        <>
          <KpiRow>
            <KpiCard label="Est. monthly savings" value={kv(recs.data, (d) => fmtCost(d.reduce((a, r) => a + r.estMonthlySavings, 0)), recs.error)} tone="ok" sub="Sum of all items; estimates overlap" />
            <KpiCard label="Recommendations" value={kv(recs.data, (d) => d.length.toLocaleString(), recs.error)} sub={ks(recs.data, (d) => `${d.filter((r) => r.confidence !== "low").length} medium or high confidence`)} />
            <KpiCard label="Top opportunity" value={kv(recs.data, (d) => (d[0] ? fmtCost(d[0].estMonthlySavings) : "n/a"), recs.error)} sub={ks(recs.data, (d) => d[0]?.title ?? "Nothing above threshold")} />
          </KpiRow>
          <Grid>
            <Recommendations data={recs.data} error={recs.error} query={f.query} />
          </Grid>
        </>
      )}

      {tab === "overview" && (
        <>
          <KpiRow>
            <KpiCard label="Total spend" value={kv(total, fmtCost, effErr)} sub={ks(eff, (d) => `${d.prompts.count.toLocaleString()} prompts in range`)} />
            <KpiCard label="Median cost per prompt" value={kv(eff, (d) => fmtCost(d.prompts.medianCost), effErr)} sub={ks(eff, (d) => `p90 ${fmtCost(d.prompts.p90Cost)} · max ${fmtCost(d.prompts.maxCost)}`)} href="/spend?tab=prompts" />
            <KpiCard label="Cache-miss waste" value={kv(eff, (d) => fmtCost(d.cacheMiss.estWastedCost), effErr)} tone={eff && eff.cacheMiss.estWastedCost >= 1 ? "warn" : "neutral"} sub={ks(eff, (d) => `${d.cacheMiss.turnsAffected.toLocaleString()} turns · ${fmtTokens(d.cacheMiss.totalMissTokens)} tokens`)} href="/spend?tab=cache" />
            <KpiCard label="Drift vs Claude Code (all time)" value={kv(recon.data, (d) => (d.sessionsCompared > 0 ? fmtDelta(d.deltaPct) : "n/a"), recon.error)} tone={driftWarn ? "warn" : "neutral"} sub={ks(recon.data, (d) => (d.sessionsCompared > 0 ? `${fmtCost(d.computedCost)} computed vs ${fmtCost(d.reportedCost)} reported` : "No cost reports yet"))} href="/spend?tab=reconciliation" />
          </KpiRow>
          <Grid>
            <ModelCostSimulator data={summary.data} error={summary.error} />
            <SpendTrend data={summary.data} error={summary.error} />
            <SpendByOrigin data={eff?.byOrigin} error={effErr} />
            <SpendByEffort data={eff?.byEffort} error={effErr} />
            <CostPerPrompt data={eff?.prompts} error={effErr} />
            <ReconciliationSummary span={6} data={recon.data} error={recon.error} href="/spend?tab=reconciliation" />
          </Grid>
          <ProjectsTable data={projects} />
        </>
      )}

      {tab === "prompts" && (
        <>
          <KpiRow>
            <KpiCard label="Prompts" value={kv(eff, (d) => d.prompts.count.toLocaleString(), effErr)} sub={ks(eff, (d) => `${fmtCost(d.prompts.totalCost)} total`)} />
            <KpiCard label="Median cost" value={kv(eff, (d) => fmtCost(d.prompts.medianCost), effErr)} sub={ks(eff, (d) => `${d.prompts.medianApiTurns} API turns · ${d.prompts.medianToolCalls} tool calls`)} />
            <KpiCard label="p90 cost" value={kv(eff, (d) => fmtCost(d.prompts.p90Cost), effErr)} sub={ks(eff, (d) => `${d.prompts.p90ApiTurns} API turns · ${d.prompts.p90ToolCalls} tool calls`)} />
            <KpiCard label="Most expensive prompt" value={kv(eff, (d) => fmtCost(d.prompts.maxCost), effErr)} sub={ks(eff, (d) => (d.prompts.unattributedTurns > 0 ? `${fmtCost(d.prompts.unattributedCost)} not attributed to a prompt` : "All turns attributed"))} />
          </KpiRow>
          <Grid>
            <CostPerPrompt span={12} data={eff?.prompts} error={effErr} />
          </Grid>
          <ExpensiveSessions data={sessions} error={sessErr} />
          <Card title="Per-prompt list">
            <EmptyState compact title="Not available yet">The efficiency API returns prompt statistics only; a ranked list of individual prompts needs an analyzer/API addition.</EmptyState>
          </Card>
        </>
      )}

      {tab === "cache" && (
        <>
          <KpiRow>
            <KpiCard label="Cache-miss waste" value={kv(eff, (d) => fmtCost(d.cacheMiss.estWastedCost), effErr)} tone={eff && eff.cacheMiss.estWastedCost >= 1 ? "warn" : "neutral"} sub={ks(eff, (d) => `${d.cacheMiss.turnsAffected.toLocaleString()} turns re-wrote cached context`)} />
            <KpiCard label="Thinking-drop waste" value={kv(eff, (d) => fmtCost(d.thinkingDrops.estWasteCost), effErr)} sub={ks(eff, (d) => `${d.thinkingDrops.events} drops · ${d.thinkingDrops.sessionsAffected} sessions`)} />
            <KpiCard label="5-minute cache writes" value={kv(eff, (d) => (d.ephemeral.total5mTokens + d.ephemeral.total1hTokens > 0 ? fmtPct(d.ephemeral.pct5m) : "n/a"), effErr)} sub={ks(eff, (d) => `${fmtTokens(d.ephemeral.total5mTokens)} of ${fmtTokens(d.ephemeral.total5mTokens + d.ephemeral.total1hTokens)} written`)} />
            <KpiCard label="Multi-model sessions" value={kv(eff, (d) => fmtPct(d.modelSwitching.multiModelPct), effErr)} sub={ks(eff, (d) => `${d.modelSwitching.switchEvents} switch events`)} />
          </KpiRow>
          <Grid>
            <CacheMissWaste data={eff?.cacheMiss} error={effErr} />
            <EphemeralTtl data={eff?.ephemeral} error={effErr} />
            <ModelSwitching data={eff?.modelSwitching} error={effErr} />
          </Grid>
          <ThinkingDrops data={eff?.thinkingDrops} error={effErr} />
        </>
      )}

      {tab === "reconciliation" && (
        <>
          <KpiRow>
            <KpiCard label="Drift (all time)" value={kv(recon.data, (d) => (d.sessionsCompared > 0 ? fmtDelta(d.deltaPct) : "n/a"), recon.error)} tone={driftWarn ? "warn" : "neutral"} sub={ks(recon.data, (d) => `${fmtCost(d.computedCost)} vs ${fmtCost(d.reportedCost)}`)} />
            <KpiCard label="Sessions compared" value={kv(recon.data, (d) => d.sessionsCompared.toLocaleString(), recon.error)} sub={ks(recon.data, (d) => `${d.sessionsWithoutReport.toLocaleString()} without a report`)} />
            <KpiCard label="Drifting sessions" value={kv(recon.data, (d) => d.driftingSessions.length.toLocaleString(), recon.error)} tone={recon.data && recon.data.driftingSessions.length > 0 ? "warn" : "neutral"} sub={ks(recon.data, (d) => `over ${d.driftThresholdPct}% drift`)} />
            <KpiCard label="Not yet reported" value={kv(recon.data, (d) => fmtCost(d.unreportedTailCost), recon.error)} sub="Turns after the last report, excluded" />
          </KpiRow>
          <CostReconciliation data={recon.data} error={recon.error} />
        </>
      )}

      {tab === "skills" && (
        <>
          <KpiRow>
            <KpiCard label="Skill invocations" value={kv(skills.data, (d) => d.totalInvocations.toLocaleString(), skills.error)} sub={ks(skills.data, (d) => `${d.sessionsWithInvocations} of ${d.sessionsInScope} sessions`)} />
            <KpiCard label="Skill listing per session" value={kv(skills.data, (d) => `~${fmtTokens(d.listing.avgListingTokens)}`, skills.error)} sub={ks(skills.data, (d) => `${d.listing.avgSkillsListed.toFixed(0)} skills · ~${d.listing.avgTokensPerSkill.toFixed(0)} tokens each`)} />
            <KpiCard label="Listing overhead" value={kv(skills.data, (d) => fmtCost(d.listing.estCost), skills.error)} sub={ks(skills.data, (d) => `${fmtCost(d.listing.avgEstCostPerSession)} per session (est.)`)} />
            <KpiCard label="Artifacts" value={kv(artifacts.data, (d) => d.totalArtifacts.toLocaleString(), artifacts.error)} sub={ks(artifacts.data, (d) => `${d.totalVersions} versions · ${fmtCost(d.totalCost)} of prompts`)} />
          </KpiRow>
          <SkillAnalytics data={skills.data} error={skills.error} />
          <ArtifactAnalytics data={artifacts.data} error={artifacts.error} />
        </>
      )}
    </>
  );
}
