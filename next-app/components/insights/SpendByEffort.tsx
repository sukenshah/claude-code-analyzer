import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtPct, fmtTokens, prettify, type SliceProps } from "./shared";

type Row = Efficiency["byEffort"][number];

/** Spend split by the reasoning effort level recorded on each turn. */
export function SpendByEffort({ data, error }: SliceProps<Efficiency["byEffort"]>) {
  const cols: Column<Row>[] = [
    { key: "e", header: "Effort", render: (r) => prettify(r.effort) },
    { key: "t", header: "Turns", numeric: true, render: (r) => r.turns.toLocaleString() },
    { key: "o", header: "Output tokens", numeric: true, render: (r) => fmtTokens(r.outputTokens) },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
    { key: "s", header: "Share", numeric: true, render: (r) => fmtPct(r.costShare * 100) },
  ];
  return (
    <Card span={6} title="Spend by effort" subtitle="Reasoning effort per turn">
      <Loadable data={data} error={error} isEmpty={(d) => d.length === 0} emptyTitle="No effort data recorded">
        {(d) => <DataTable caption="Spend by effort level" columns={cols} rows={d} rowKey={(r) => r.effort} />}
      </Loadable>
    </Card>
  );
}
