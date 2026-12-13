import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtPct, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Row = Efficiency["toolReliability"][number];

/** (For Quality & Output) Top 10 tools by call count with error rate. `errorRate` is the overall rate (percent). */
export function ToolReliability({ data, error, errorRate = 0 }: SliceProps<Efficiency["toolReliability"]> & { errorRate?: number }) {
  const cols: Column<Row>[] = [
    { key: "t", header: "Tool", render: (r) => <span className={s.mono}>{r.tool}</span> },
    { key: "c", header: "Calls", numeric: true, render: (r) => r.calls.toLocaleString() },
    { key: "e", header: "Errors", numeric: true, render: (r) => r.errors.toLocaleString() },
    { key: "r", header: "Error rate", numeric: true, strong: true, render: (r) => fmtPct(r.errorRate, 1) },
  ];
  return (
    <Card title="Tool reliability" subtitle="Top 10 tools by call count" meta={data ? `Overall error rate ${fmtPct(errorRate, 1)}` : undefined}>
      <Loadable data={data} error={error} isEmpty={(d) => d.length === 0} emptyTitle="No tool calls recorded">
        {(d) => <DataTable caption="Tool reliability" columns={cols} rows={[...d].sort((a, b) => b.calls - a.calls).slice(0, 10)} rowKey={(r) => r.tool} />}
      </Loadable>
    </Card>
  );
}
