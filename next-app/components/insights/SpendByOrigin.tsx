import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtPct, ORIGIN_LABELS, prettify, type SliceProps } from "./shared";

type Row = Efficiency["byOrigin"][number];

/** Spend by who started the prompt (typed, peer, task notification, scheduled...). */
export function SpendByOrigin({ data, error }: SliceProps<Efficiency["byOrigin"]>) {
  const cols: Column<Row>[] = [
    { key: "o", header: "Origin", render: (r) => ORIGIN_LABELS[r.origin] ?? prettify(r.origin) },
    { key: "p", header: "Prompts", numeric: true, render: (r) => r.prompts.toLocaleString() },
    { key: "t", header: "Turns", numeric: true, render: (r) => r.turns.toLocaleString() },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
    { key: "s", header: "Share", numeric: true, render: (r) => fmtPct(r.costShare * 100) },
  ];
  return (
    <Card span={6} title="Spend by origin" subtitle="Who started the prompt">
      <Loadable data={data} error={error} isEmpty={(d) => d.length === 0} emptyTitle="No prompts in this range">
        {(d) => <DataTable caption="Spend by prompt origin" columns={cols} rows={d} rowKey={(r) => r.origin} />}
      </Loadable>
    </Card>
  );
}
