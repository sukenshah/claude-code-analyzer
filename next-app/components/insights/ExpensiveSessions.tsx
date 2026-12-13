import Link from "next/link";
import type { SessionSummary } from "@/lib/types";
import { Card, DataTable, type Column } from "@/components/ui";
import { promptCount } from "@/hooks/useSessions";
import { Loadable } from "./Loadable";
import { fmtCost, sessionHref, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Costliest sessions in range with prompts and cost per prompt (stand-in for a per-prompt list, which the API does not expose). */
export function ExpensiveSessions({ data, error }: SliceProps<SessionSummary[]>) {
  const cols: Column<SessionSummary>[] = [
    { key: "t", header: "Session", truncate: true, render: (x) => <Link className={s.link} href={sessionHref(x.sessionId)}>{x.meta.aiTitle ?? `${x.sessionId.slice(0, 8)}…`}</Link> },
    { key: "p", header: "Project", truncate: true, render: (x) => x.projectName },
    { key: "n", header: "Prompts", numeric: true, render: (x) => promptCount(x).toLocaleString() },
    { key: "pp", header: "Per prompt", numeric: true, render: (x) => promptCount(x) > 0 ? fmtCost(x.totalCost / promptCount(x)) : "n/a" },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (x) => fmtCost(x.totalCost) },
  ];
  return (
    <Card title="Most expensive sessions" subtitle="Whole-session cost for sessions active in this range" meta="Top 10">
      <Loadable data={data} error={error} isEmpty={(d) => d.length === 0} emptyTitle="No sessions in this range">
        {(d) => <DataTable caption="Most expensive sessions" columns={cols} rows={[...d].sort((a, b) => b.totalCost - a.totalCost).slice(0, 10)} rowKey={(x) => x.sessionId} />}
      </Loadable>
    </Card>
  );
}
