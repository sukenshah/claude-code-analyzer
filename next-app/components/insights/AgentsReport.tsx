"use client";

import Link from "next/link";
import { Card, Grid, KpiCard, KpiRow, PageHeader, Tabs, useActiveTab, type TabDef } from "@/components/ui";
import type { SubagentAnalytics as Subagents, BackgroundAnalytics as Background, SkillAnalytics as Skills } from "@claude-analyzer/analyzer";
import { withFilters } from "@/hooks/useFilters";
import { useApi } from "@/hooks/useRefresh";
import { SubagentAnalytics } from "../SubagentAnalytics";
import { BackgroundTasks } from "../BackgroundTasks";
import { SkillAnalytics } from "../SkillAnalytics";
import { useEfficiency } from "./useEfficiency";
import { kv, ks } from "./kpi";
import { fmtCost, fmtPct, fmtTokens } from "./shared";
import { SubagentVsMain } from "./SubagentVsMain";
import { HookOverhead } from "./HookOverhead";
import { PermissionModeSpend } from "./PermissionModeSpend";
import { PermissionsBashHealth } from "./PermissionsBashHealth";
import s from "./Insights.module.css";

const TABS: TabDef[] = [
  { id: "subagents", label: "Subagents" },
  { id: "background", label: "Background & scheduled" },
  { id: "skills", label: "Skills & plugins" },
  { id: "hooks", label: "Hooks" },
  { id: "permissions", label: "Permissions" },
];

const fmtDur = (ms: number) => (ms >= 60000 ? `${(ms / 60000).toFixed(1)}m` : `${(ms / 1000).toFixed(1)}s`);

/** /agents: subagents, background and scheduled work, skills and plugins, hooks, permissions. */
export function AgentsReport() {
  const tab = useActiveTab(TABS);
  const { filters: f, data: eff, error: effErr } = useEfficiency();
  const subs = useApi<Subagents>("/api/subagents");
  const bg = useApi<Background>("/api/background");
  const skills = useApi<Skills>(withFilters("/api/skills", f.query));

  return (
    <>
      <PageHeader title="Agents & Automation" subtitle="Subagents, background tasks, skills, hooks and permissions. Subagent and background cards cover all time." />
      <Tabs tabs={TABS} aria-label="Agents sections" />

      {tab === "subagents" && (
        <>
          <KpiRow>
            <KpiCard label="Subagent spend share" value={kv(eff, (d) => fmtPct(d.subagentShare.subagentCostPct, 1), effErr)} sub={ks(eff, (d) => `${fmtCost(d.subagentShare.subagentCost)} of ${fmtCost(d.subagentShare.mainCost + d.subagentShare.subagentCost)}`)} />
            <KpiCard label="Subagents" value={kv(subs.data, (d) => d.total.toLocaleString(), subs.error)} sub={ks(subs.data, (d) => `${fmtCost(d.totalCost)} total · ${Object.entries(d.byShape).map(([k, v]) => `${k} ${v}`).join(", ") || "no shapes"}`)} />
            <KpiCard label="Model mismatches" value={kv(subs.data, (d) => d.mismatches.count.toLocaleString(), subs.error)} tone={subs.data && subs.data.mismatches.count > 0 ? "warn" : "neutral"} sub={ks(subs.data, (d) => fmtCost(d.mismatches.cost))} />
            <KpiCard label="No finished flag" value={kv(subs.data, (d) => d.noFinishedFlag.count.toLocaleString(), subs.error)} sub={ks(subs.data, (d) => `${fmtCost(d.noFinishedFlag.cost)} · unknown, not failed`)} />
          </KpiRow>
          <SubagentVsMain data={eff?.subagentShare} error={effErr} />
          <SubagentAnalytics data={subs.data} error={subs.error} />
          <Grid>
            <Card span={6} title="Background tasks" meta={<Link className={s.link} href="/agents?tab=background">Open tab &rarr;</Link>}>
              {bg.error ? <p className={s.note}>Could not load background tasks.</p> : (
                <dl className={s.kv}>
                  <dt>Tasks</dt><dd>{kv(bg.data, (d) => d.totalTasks.toLocaleString())}</dd>
                  <dt>Success rate</dt><dd>{kv(bg.data, (d) => (d.successRate != null ? `${(d.successRate * 100).toFixed(0)}%` : "n/a"))}</dd>
                  <dt>Scheduled fires</dt><dd>{kv(bg.data, (d) => d.totalFires.toLocaleString())}</dd>
                </dl>
              )}
            </Card>
            <Card span={6} title="Hooks" meta={<Link className={s.link} href="/agents?tab=hooks">Open tab &rarr;</Link>}>
              {effErr ? <p className={s.note}>Could not load hook stats.</p> : (
                <dl className={s.kv}>
                  <dt>Invocations</dt><dd>{kv(eff, (d) => d.hooks.totalInvocations.toLocaleString())}</dd>
                  <dt>Failures</dt><dd>{kv(eff, (d) => d.hooks.totalErrors.toLocaleString())}</dd>
                </dl>
              )}
            </Card>
          </Grid>
        </>
      )}

      {tab === "background" && (
        <>
          <KpiRow>
            <KpiCard label="Background tasks" value={kv(bg.data, (d) => d.totalTasks.toLocaleString(), bg.error)} sub={ks(bg.data, (d) => (d.successRate != null ? `${(d.successRate * 100).toFixed(0)}% success${d.duration.count > 0 ? ` · median ${fmtDur(d.duration.medianMs)}` : ""}` : "No finished tasks"))} />
            <KpiCard label="Task-notification prompts" value={kv(bg.data, (d) => fmtCost(d.taskNotificationPrompts.cost), bg.error)} sub={ks(bg.data, (d) => `${d.taskNotificationPrompts.prompts} prompts`)} />
            <KpiCard label="Scheduled prompts" value={kv(bg.data, (d) => fmtCost(d.scheduledPrompts.cost), bg.error)} sub={ks(bg.data, (d) => `${d.scheduledPrompts.prompts} prompts`)} />
            <KpiCard label="Scheduled fires" value={kv(bg.data, (d) => d.totalFires.toLocaleString(), bg.error)} sub={ks(bg.data, (d) => `${d.jobs.length} jobs`)} />
          </KpiRow>
          <BackgroundTasks data={bg.data} error={bg.error} />
        </>
      )}

      {tab === "skills" && (
        <>
          <KpiRow>
            <KpiCard label="Skill invocations" value={kv(skills.data, (d) => d.totalInvocations.toLocaleString(), skills.error)} sub={ks(skills.data, (d) => `${d.sessionsWithInvocations} of ${d.sessionsInScope} sessions`)} />
            <KpiCard label="Plugins with skills" value={kv(skills.data, (d) => d.plugins.length.toLocaleString(), skills.error)} sub={ks(skills.data, (d) => `${d.skills.length} skills used`)} />
            <KpiCard label="Skill listing per session" value={kv(skills.data, (d) => `~${fmtTokens(d.listing.avgListingTokens)}`, skills.error)} sub={ks(skills.data, (d) => `${fmtCost(d.listing.avgEstCostPerSession)} per session (est.)`)} />
            <KpiCard label="Listed, never invoked" value={kv(skills.data, (d) => d.neverInvoked.length.toLocaleString(), skills.error)} tone={skills.data && skills.data.neverInvoked.length > 0 ? "warn" : "neutral"} sub="Paying context rent for nothing" />
          </KpiRow>
          <p className={s.note}>Per-skill invocation cost is on <Link className={s.link} href="/spend?tab=skills">Spend &rsaquo; Skills &amp; artifacts</Link>.</p>
          <SkillAnalytics data={skills.data} error={skills.error} sections={["plugins", "unused"]} />
        </>
      )}

      {tab === "hooks" && (
        <>
          <KpiRow>
            <KpiCard label="Hook invocations" value={kv(eff, (d) => d.hooks.totalInvocations.toLocaleString(), effErr)} />
            <KpiCard label="Errors" value={kv(eff, (d) => d.hooks.totalErrors.toLocaleString(), effErr)} tone={eff && eff.hooks.totalErrors > 0 ? "warn" : "neutral"} sub={ks(eff, (d) => `${fmtPct(d.hooks.errorRate, 1)} error rate`)} />
            <KpiCard label="Total time added" value={kv(eff, (d) => `${(d.hooks.totalDurationMs / 1000).toFixed(1)}s`, effErr)} />
            <KpiCard label="Average per invocation" value={kv(eff, (d) => `${d.hooks.avgDurationMs.toFixed(0)} ms`, effErr)} />
          </KpiRow>
          <HookOverhead data={eff?.hooks} error={effErr} />
        </>
      )}

      {tab === "permissions" && (
        <>
          <KpiRow>
            <KpiCard label="Permission decisions" value={kv(eff, (d) => d.permissions.total.toLocaleString(), effErr)} sub={ks(eff, (d) => `${d.permissions.autoApproved.toLocaleString()} auto-approved`)} />
            <KpiCard label="Manual approval rate" value={kv(eff, (d) => fmtPct(d.permissions.manualRate ?? 0, 1), effErr)} sub={ks(eff, (d) => `${d.permissions.manualApproved.toLocaleString()} manual`)} />
            <KpiCard label="Rejected" value={kv(eff, (d) => d.permissions.rejected.toLocaleString(), effErr)} tone={eff && eff.permissions.rejected > 0 ? "warn" : "neutral"} />
            <KpiCard label="Bash timeouts" value={kv(eff, (d) => d.bashHealth.timeouts.toLocaleString(), effErr)} tone={eff && eff.bashHealth.timeouts > 0 ? "warn" : "neutral"} sub={ks(eff, (d) => `of ${d.bashHealth.calls.toLocaleString()} Bash calls`)} />
          </KpiRow>
          <PermissionsBashHealth data={eff ? { permissions: eff.permissions, bashHealth: eff.bashHealth } : null} error={effErr} />
          <PermissionModeSpend data={eff?.permissionModes ?? (eff ? { rows: [], sessionsWithChanges: 0, totalChanges: 0, commandPermissionEvents: 0 } : null)} error={effErr} />
        </>
      )}
    </>
  );
}
