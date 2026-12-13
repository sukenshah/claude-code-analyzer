import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Row = { metric: string; median: string; p90: string; max: string };

/** Distribution of cost, API turns and tool calls per prompt (median / p90 / max). */
export function CostPerPrompt({ data, error, span = 6 }: SliceProps<Efficiency["prompts"]> & { span?: number }) {
  const cols: Column<Row>[] = [
    { key: "m", header: "Metric", render: (r) => r.metric },
    { key: "med", header: "Median", numeric: true, render: (r) => r.median },
    { key: "p90", header: "p90", numeric: true, render: (r) => r.p90 },
    { key: "max", header: "Max", numeric: true, render: (r) => r.max },
  ];
  return (
    <Card span={span} title="Cost per prompt" subtitle="One prompt = everything Claude did for one message">
      <Loadable data={data} error={error} isEmpty={(d) => d.count === 0} emptyTitle="No prompts in this range">
        {(d) => (
          <>
            <DataTable
              caption="Per-prompt cost distribution"
              columns={cols}
              rowKey={(r) => r.metric}
              rows={[
                { metric: "Cost", median: fmtCost(d.medianCost), p90: fmtCost(d.p90Cost), max: fmtCost(d.maxCost) },
                { metric: "API turns", median: String(d.medianApiTurns), p90: String(d.p90ApiTurns), max: "n/a" },
                { metric: "Tool calls", median: String(d.medianToolCalls), p90: String(d.p90ToolCalls), max: "n/a" },
              ]}
            />
            <p className={s.small} style={{ marginTop: "var(--sp-3)" }}>
              {d.count.toLocaleString()} prompts, {fmtCost(d.totalCost)} total
              {d.unattributedTurns > 0 ? ` · ${d.unattributedTurns.toLocaleString()} turns (${fmtCost(d.unattributedCost)}) not attributed to a prompt` : ""}
            </p>
          </>
        )}
      </Loadable>
    </Card>
  );
}
