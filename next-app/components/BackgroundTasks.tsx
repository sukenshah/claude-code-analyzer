import Link from "next/link";
import type { BackgroundAnalytics as Analytics, BackgroundKindRow, BackgroundTaskRow, JobRollupRow } from "@claude-analyzer/analyzer";
import { Badge, Card, DataTable, EmptyState, Grid, Skeleton, type BadgeTone, type Column } from "@/components/ui";
import { fmtCost, sessionHref, type SliceProps } from "./insights/shared";
import s from "./insights/Insights.module.css";

function fmtDur(ms: number): string {
  return ms >= 60000 ? `${(ms / 60000).toFixed(1)}m` : `${(ms / 1000).toFixed(1)}s`;
}
const stamp = (iso?: string) => iso?.slice(0, 16).replace("T", " ") ?? "n/a";
const statusTone = (st: string): BadgeTone => (st === "completed" ? "good" : st === "failed" ? "bad" : st === "running" ? "accent" : "neutral");

/** Background shell/agent tasks, scheduled jobs and recent tasks. */
export function BackgroundTasks({ data, error }: SliceProps<Analytics>) {
  const kindCols: Column<BackgroundKindRow>[] = [
    { key: "k", header: "Kind", render: (r) => r.kind },
    { key: "n", header: "Tasks", numeric: true, render: (r) => r.count.toLocaleString() },
    { key: "c", header: "Completed", numeric: true, render: (r) => r.completed.toLocaleString() },
    { key: "f", header: "Failed", numeric: true, render: (r) => (r.failed > 0 ? <span className={s.bad}>{r.failed}</span> : "0") },
    { key: "r", header: "Running", numeric: true, render: (r) => r.running.toLocaleString() },
    { key: "m", header: "Median", numeric: true, render: (r) => (r.medianMs ? fmtDur(r.medianMs) : "n/a") },
    { key: "p", header: "p90", numeric: true, render: (r) => (r.p90Ms ? fmtDur(r.p90Ms) : "n/a") },
  ];
  const jobCols: Column<JobRollupRow>[] = [
    { key: "j", header: "Job", truncate: true, render: (j) => <>{j.name}{!j.inJobsDir && <span className={s.small}> (log only)</span>}</> },
    { key: "s", header: "Schedule", render: (j) => <span className={s.mono}>{j.schedule ?? "n/a"}</span> },
    { key: "st", header: "State", render: (j) => `${j.state ?? (j.recurring === false ? "one-shot" : j.recurring ? "recurring" : "n/a")}${j.enabled === false ? " (disabled)" : ""}` },
    { key: "f", header: "Fires", numeric: true, render: (j) => j.fires.toLocaleString() },
    { key: "l", header: "Last run", numeric: true, render: (j) => stamp(j.lastFire ?? j.lastRun) },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (j) => fmtCost(j.cost) },
  ];
  const taskCols: Column<BackgroundTaskRow>[] = [
    { key: "t", header: "Task", truncate: true, render: (t) => <>{t.description ?? <span className={s.mono}>{t.id.slice(0, 8)}</span>} · <Link className={s.link} href={sessionHref(t.sessionId)}>session</Link></> },
    { key: "k", header: "Kind", render: (t) => t.kind },
    { key: "s", header: "Status", render: (t) => <Badge tone={statusTone(t.status)}>{t.status}</Badge> },
    { key: "d", header: "Duration", numeric: true, render: (t) => (t.durationMs != null ? fmtDur(t.durationMs) : "n/a") },
    { key: "st", header: "Started", numeric: true, render: (t) => stamp(t.startTs) },
  ];

  if (error) return <Card><EmptyState error title="Could not load background tasks">{error}</EmptyState></Card>;
  if (!data) return <Card title="Background tasks"><Skeleton lines={5} height={18} /></Card>;
  const empty = data.totalTasks === 0 && data.totalFires === 0 && data.jobs.length === 0 && data.taskNotificationPrompts.prompts === 0 && data.scheduledPrompts.prompts === 0;
  if (empty) return <Card title="Background tasks and scheduling"><EmptyState compact title="No background or scheduled activity found" /></Card>;
  return (
    <Grid>
      {data.byKind.length > 0 && (
        <Card span={12} title="Tasks by kind" subtitle="Background shell and agent tasks (task_status attachments). All time.">
          <DataTable caption="Background tasks by kind" columns={kindCols} rows={data.byKind} rowKey={(r) => r.kind} />
        </Card>
      )}
      <Card span={12} title="Scheduled jobs" subtitle="Jobs from ~/.claude/jobs plus fires seen in logs" meta={data.jobs.length > 15 ? "Top 15" : undefined}>
        <DataTable caption="Scheduled jobs" columns={jobCols} rows={data.jobs.slice(0, 15)} rowKey={(j) => j.key} empty={<EmptyState compact title="No scheduled jobs" />} />
      </Card>
      <Card span={12} title="Recent tasks" meta={data.tasks.length > 15 ? "Latest 15" : undefined}>
        <DataTable caption="Recent background tasks" columns={taskCols} rows={data.tasks.slice(0, 15)} rowKey={(t) => `${t.sessionId}-${t.id}`} empty={<EmptyState compact title="No background tasks" />} />
      </Card>
    </Grid>
  );
}
