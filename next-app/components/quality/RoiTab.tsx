"use client";

import Link from "next/link";
import { Card, DataTable, KpiCard, KpiRow, ShareBar, Grid, type Column } from "@/components/ui";
import { Loadable } from "../insights/Loadable";
import { kv, ks } from "../insights/kpi";
import { fmtCost, fmtPct, prettify } from "../insights/shared";
import { fmtNum } from "./shared";
import type { QualityData, QualityProject } from "./types";
import s from "./RoiTab.module.css";

/** /quality, ROI tab: spend reframed as value delivered. */
export function RoiTab({ data, error }: { data: QualityData | null; error: string | null }) {
  const r = data?.roi;
  const g = data?.global;
  const co = data?.costByOutcome;
  const projCols: Column<QualityProject>[] = [
    { key: "p", header: "Project", truncate: true, render: (p) => (p.projectKey ? <Link className={s.link} href={`/project/${encodeURIComponent(p.projectKey)}`}>{p.projectName}</Link> : p.projectName) },
    { key: "su", header: "Success", numeric: true, render: (p) => (p.scoredSessions > 0 ? fmtPct(p.achievedRate) : "n/a") },
    { key: "se", header: "Sessions", numeric: true, render: (p) => p.sessions },
    { key: "c", header: "Commits", numeric: true, render: (p) => p.gitCommits },
    { key: "l", header: "Lines added", numeric: true, render: (p) => `+${fmtNum(p.linesAdded)}` },
    { key: "co", header: "Cost", numeric: true, strong: true, render: (p) => fmtCost(p.totalCost) },
  ];
  return (
    <>
      <KpiRow>
        <KpiCard label="$ per commit" value={kv(r, (d) => (g && g.totalCommits > 0 ? fmtCost(d.costPerCommit) : "n/a"), error)} sub={ks(r, (d) => `${fmtCost(d.totalCost)} over ${g?.totalCommits ?? 0} commits`)} />
        <KpiCard label="Lines per $" value={kv(r, (d) => Math.round(d.linesPerDollar).toLocaleString(), error)} sub={ks(g, (d) => `+${fmtNum(d.totalLinesAdded)} / -${fmtNum(d.totalLinesRemoved)} lines`)} />
        <KpiCard label="$ per active minute" value={kv(r, (d) => fmtCost(d.costPerMinute), error)} sub={ks(g, (d) => `avg ${Math.round(d.avgDurationMinutes)} min per session`)} />
        <KpiCard label="$ per file changed" value={kv(r, (d) => fmtCost(d.costPerFileModified), error)} sub={ks(r, (d) => `${fmtCost(d.costPer100Lines)} per 100 lines · ${fmtCost(d.costPerSession)} per session`)} />
      </KpiRow>

      <div className={s.stack}>
        <Grid>
          <Card span={6} title="Spend by goal category" subtitle="Session cost split by each session's goal mix">
            <Loadable data={data} error={error} isEmpty={(d) => d.costByGoalCategory.length === 0} emptyTitle="No goal data">
              {(d) => <ShareBar aria-label="Spend by goal category" format={fmtCost} rows={d.costByGoalCategory.map((x) => ({ key: x.name, label: prettify(x.name), value: x.cost }))} />}
            </Loadable>
          </Card>
          <Card span={6} title="Spend by language" subtitle="Session cost weighted by files touched">
            <Loadable data={data} error={error} isEmpty={(d) => d.costByLanguage.length === 0} emptyTitle="No language data">
              {(d) => <ShareBar aria-label="Spend by language" format={fmtCost} rows={d.costByLanguage.map((x) => ({ key: x.name, label: x.name, value: x.cost }))} />}
            </Loadable>
          </Card>
        </Grid>

        {co && (co.achievedCount > 0 || co.notAchievedCount > 0) && (
          <Card title="Cost by outcome" subtitle="Average session cost for goals achieved vs not: is spend buying results?">
            <div className={s.compare}>
              <div className={s.block}><div className={s.blockLabel}>Achieved</div><div className={s.blockValue}>{fmtCost(co.achievedAvgCost)}</div><div className={s.blockSub}>avg · {co.achievedCount} sessions</div></div>
              <div className={s.vs}>vs</div>
              <div className={s.block}><div className={s.blockLabel}>Not achieved</div><div className={s.blockValue}>{fmtCost(co.notAchievedAvgCost)}</div><div className={s.blockSub}>avg · {co.notAchievedCount} sessions</div></div>
            </div>
          </Card>
        )}

        <Card title="Projects by quality" subtitle="Success rate, output and cost per project">
          <Loadable data={data} error={error} isEmpty={(d) => d.projectBreakdown.length === 0} emptyTitle="No project data">
            {(d) => <DataTable caption="Projects by quality" columns={projCols} rows={d.projectBreakdown} rowKey={(p) => p.projectKey ?? p.projectName} />}
          </Loadable>
        </Card>
      </div>
    </>
  );
}
