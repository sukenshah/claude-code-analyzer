import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtTokens, prettify, type SliceProps } from "./shared";

type Row = Efficiency["cacheMiss"]["byReason"][number];

/** Tokens re-billed at the cache-write rate instead of cache-read, grouped by invalidation reason. */
export function CacheMissWaste({ data, error }: SliceProps<Efficiency["cacheMiss"]>) {
  const cols: Column<Row>[] = [
    { key: "r", header: "Reason", render: (r) => prettify(r.reason) },
    { key: "t", header: "Tokens", numeric: true, render: (r) => fmtTokens(r.tokens) },
    { key: "c", header: "Est. wasted", numeric: true, strong: true, render: (r) => fmtCost(r.estCost) },
  ];
  return (
    <Card span={6} title="Cache-miss waste" subtitle="Tokens that should have hit the prompt cache, by why it was invalidated">
      <Loadable data={data} error={error} isEmpty={(d) => d.byReason.length === 0} emptyTitle="No cache-miss diagnostics" emptyHint="None recorded in these sessions.">
        {(d) => <DataTable caption="Cache-miss waste by reason" columns={cols} rows={d.byReason} rowKey={(r) => r.reason} />}
      </Loadable>
    </Card>
  );
}
