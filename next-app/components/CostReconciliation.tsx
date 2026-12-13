import Link from "next/link";
import type { CostReconciliation as Reconciliation, SessionReconciliation } from "@claude-analyzer/analyzer";
import { Card, DataTable, EmptyState, Grid, Skeleton, type Column } from "@/components/ui";
import { fmtSigned, fmtDelta, sessionHref, type SliceProps } from "./insights/shared";
import s from "./insights/Insights.module.css";

type ModelRow = Reconciliation["byModel"][number];

/** Our computed cost vs Claude Code's self-reported cost (cost-state records): by model and drifting sessions. */
export function CostReconciliation({ data, error }: SliceProps<Reconciliation>) {
  const modelCols: Column<ModelRow>[] = [
    { key: "m", header: "Model", render: (m) => <span className={s.mono}>{m.model}</span> },
    { key: "c", header: "Computed", numeric: true, render: (m) => fmtSigned(m.computedCost) },
    { key: "r", header: "Reported", numeric: true, render: (m) => fmtSigned(m.reportedCost) },
    { key: "d", header: "Drift", numeric: true, strong: true, render: (m) => fmtDelta(m.deltaPct) },
  ];
  const sessionCols: Column<SessionReconciliation>[] = [
    { key: "s", header: "Session", truncate: true, render: (r) => <Link className={s.link} href={sessionHref(r.sessionId)}>{r.title ?? r.sessionId.slice(0, 8)}</Link> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "c", header: "Computed", numeric: true, render: (r) => fmtSigned(r.computedCost) },
    { key: "r", header: "Reported", numeric: true, render: (r) => fmtSigned(r.reportedCost) },
    { key: "d", header: "Drift", numeric: true, strong: true, render: (r) => fmtDelta(r.deltaPct) },
  ];

  if (error) return <Card><EmptyState error title="Could not load reconciliation">{error}</EmptyState></Card>;
  if (!data) return <Grid><Card span={5} title="By model"><Skeleton lines={4} height={18} /></Card><Card span={7} title="Drifting sessions"><Skeleton lines={4} height={18} /></Card></Grid>;
  if (data.sessionsCompared === 0) {
    return (
      <Card title="Cost reconciliation">
        <EmptyState compact title="No Claude Code cost reports yet">
          {data.sessionsWithoutReport} sessions have no report; older Claude Code versions do not write one.
        </EmptyState>
      </Card>
    );
  }
  return (
    <Grid>
      <Card span={5} title="By model" subtitle="This analyzer prices each turn from its tokens; Claude Code also covers requests that never reach the transcript (titles, classifiers, side queries).">
        <DataTable caption="Computed vs reported cost by model" columns={modelCols} rows={data.byModel} rowKey={(m) => m.model} empty={<EmptyState compact title="No per-model data" />} />
      </Card>
      <Card span={7} title={`Sessions drifting more than ${data.driftThresholdPct}%`} subtitle="Whole-history comparison; all projects and dates">
        <DataTable caption="Drifting sessions" columns={sessionCols} rows={data.driftingSessions} rowKey={(r) => r.sessionId} empty={<EmptyState compact title="None">No session drifts past the threshold.</EmptyState>} />
      </Card>
    </Grid>
  );
}
