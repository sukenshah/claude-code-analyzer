"use client";

import type { HumanEdits, HumanEditRow } from "@claude-analyzer/analyzer";
import { Badge, Card, DataTable, EmptyState, KpiCard, KpiRow, type Column } from "@/components/ui";
import { useApi } from "@/hooks/useRefresh";
import { useFilters, withFilters } from "@/hooks/useFilters";
import { Loadable } from "../insights/Loadable";
import { kv, ks } from "../insights/kpi";
import { fmtPct } from "../insights/shared";
import s from "../insights/Insights.module.css";

function fmtMinutes(m: number | null): string {
  if (m === null) return "n/a";
  if (m < 1) return `${Math.round(m * 60)}s`;
  if (m < 90) return `${m.toFixed(m < 10 ? 1 : 0)}m`;
  return `${(m / 60).toFixed(1)}h`;
}
const fmtDate = (ts: string) => (ts ? new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "n/a");

/** Quality & Output, Code churn tab: files you edited outside Claude (edited_text_file) and how often that followed a Claude edit. Follows the range/project filters. */
export function YourEdits() {
  const f = useFilters();
  const { data, error } = useApi<HumanEdits>(withFilters("/api/human-edits", f.query));
  const cols: Column<HumanEditRow>[] = [
    { key: "f", header: "File", truncate: true, render: (r) => <><span className={s.mono} title={r.path}>{r.path.length > 60 ? `…${r.path.slice(-59)}` : r.path}</span>{r.touchedUp && <> <Badge tone="warn">touched up</Badge></>}</> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "u", header: "Your edits", numeric: true, strong: true, render: (r) => r.userEdits.toLocaleString() },
    { key: "sh", header: "By Claude's shell", numeric: true, render: (r) => r.shellEdits.toLocaleString() },
    { key: "c", header: "Claude edits", numeric: true, render: (r) => r.claudeEdits.toLocaleString() },
    { key: "m", header: "After Claude", numeric: true, render: (r) => fmtMinutes(r.minutesAfterClaude) },
    { key: "d", header: "Last", numeric: true, render: (r) => fmtDate(r.lastTs) },
  ];
  return (
    <>
      <KpiRow>
        <KpiCard label="Files you edited" value={kv(data, (d) => d.files.toLocaleString(), error)} sub={ks(data, (d) => `${d.totalEdits.toLocaleString()} outside edits in ${d.sessionsWithEdits} sessions`)} />
        <KpiCard label="Changed by Claude's shell" value={kv(data, (d) => d.shellEdits.toLocaleString(), error)} sub={ks(data, (d) => `${d.shellFiles.toLocaleString()} files via sed -i, prettier, git checkout, ... (not counted as yours)`)} />
        <KpiCard label="Claude files you touched up" value={kv(data, (d) => fmtPct(d.touchedUpPct * 100, 1), error)} sub={ks(data, (d) => `${d.touchedUpFiles.toLocaleString()} of ${d.claudeEditedFiles.toLocaleString()} files Claude edited`)} />
        <KpiCard label="Median time to touch-up" value={kv(data, (d) => fmtMinutes(d.medianMinutes), error)} sub={ks(data, (d) => (d.medianMinutes === null ? "no dated touch-ups" : `p90 ${fmtMinutes(d.p90Minutes)} · ${d.datedFiles} files`))} />
      </KpiRow>
      <Card title="Your edits" subtitle="Files you changed outside Claude mid-session; touched up = you edited it after Claude did. Changes explained by Claude's own Bash/git commands are shown separately and not counted as yours" meta={data && data.rows.length > 25 ? "Top 25" : undefined}>
        <Loadable data={data} error={error} isEmpty={(d) => d.rows.length === 0} emptyTitle="No outside edits recorded">
          {(d) => <DataTable caption="Files you edited outside Claude" columns={cols} rows={d.rows.slice(0, 25)} rowKey={(r) => r.projectName + r.path} empty={<EmptyState compact title="No files" />} />}
        </Loadable>
      </Card>
    </>
  );
}
