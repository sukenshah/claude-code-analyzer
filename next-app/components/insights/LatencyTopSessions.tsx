import Link from "next/link";
import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtMs, sessionHref, shortId, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Row = Efficiency["latency"]["topSessions"][number];

/** Sessions with the most main-thread wall time, with thinking and tool-execution time. */
export function LatencyTopSessions({ data, error }: SliceProps<Efficiency["latency"]>) {
  const cols: Column<Row>[] = [
    { key: "s", header: "Session", render: (r) => <Link className={`${s.link} ${s.mono}`} href={sessionHref(r.sessionId)}>{shortId(r.sessionId)}</Link> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "w", header: "Wall time", numeric: true, strong: true, render: (r) => fmtMs(r.turnWallMs) },
    { key: "t", header: "Thinking", numeric: true, render: (r) => fmtMs(r.thinkingMs) },
    { key: "e", header: "Tool exec", numeric: true, render: (r) => fmtMs(r.toolExecWallMs) },
    { key: "sa", header: "Subagent tool exec", numeric: true, render: (r) => fmtMs(r.subagentToolExecMs) },
  ];
  return (
    <Card title="Longest sessions" subtitle="By main-thread wall time">
      <Loadable data={data} error={error} isEmpty={(d) => d.topSessions.length === 0} emptyTitle="No sessions with timing data">
        {(d) => <DataTable caption="Sessions with the most wall time" columns={cols} rows={d.topSessions} rowKey={(r) => r.sessionId} />}
      </Loadable>
    </Card>
  );
}
