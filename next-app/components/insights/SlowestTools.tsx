import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtMs, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Row = Efficiency["latency"]["byTool"][number];

/** Per-tool execution time, summed per call across main thread and subagents (parallel calls overlap). */
export function SlowestTools({ data, error }: SliceProps<Efficiency["latency"]>) {
  const cols: Column<Row>[] = [
    { key: "t", header: "Tool", render: (r) => <span className={s.mono}>{r.tool}</span> },
    { key: "n", header: "Calls", numeric: true, render: (r) => r.count.toLocaleString() },
    { key: "tot", header: "Total", numeric: true, strong: true, render: (r) => fmtMs(r.totalMs) },
    { key: "avg", header: "Avg", numeric: true, render: (r) => fmtMs(r.avgMs) },
    { key: "max", header: "Max", numeric: true, render: (r) => fmtMs(r.maxMs) },
  ];
  return (
    <Card span={5} title="Slowest tools" subtitle="Summed per call, main + subagents; parallel calls overlap">
      <Loadable data={data} error={error} isEmpty={(d) => d.byTool.length === 0} emptyTitle="No tool timings">
        {(d) => <DataTable caption="Slowest tools" columns={cols} rows={d.byTool} rowKey={(r) => r.tool} />}
      </Loadable>
    </Card>
  );
}
