"use client";

import { useState } from "react";
import type { GlobalSummary } from "@/lib/types";
import { Card, DataTable, ShareBar, modelColor, type Column } from "@/components/ui";
import { usePlan } from "@/hooks/usePlan";
import { simulateCost, COMPARE_MODELS } from "@/lib/pricing";
import { Loadable } from "./Loadable";
import { fmtCost, fmtSigned, fmtTokens, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Row = { model: string; cost: number; tokens: number; sim: number; delta: number; baseline: boolean };

/** Cost per model plus the "what if everything ran on model X" simulator. All-time data (the summary API ignores filters). */
export function ModelCostSimulator({ data, error }: SliceProps<GlobalSummary>) {
  const { plan } = usePlan();
  const [compare, setCompare] = useState(COMPARE_MODELS[1]!.id);
  const compareLabel = COMPARE_MODELS.find((m) => m.id === compare)?.label ?? compare;

  return (
    <Card
      span={6}
      title="By model"
      subtitle="All time. Compare what the same tokens would cost on another model."
      meta={
        <label className={s.control}>
          Compare to
          <select className={s.select} value={compare} onChange={(e) => setCompare(e.target.value)} aria-label="Comparison model">
            {COMPARE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
      }
    >
      <Loadable data={data} error={error} isEmpty={(d) => Object.keys(d.byModel).length === 0} emptyTitle="No model usage yet">
        {(d) => {
          const models = Object.entries(d.byModel).filter(([m]) => m !== "<synthetic>").sort((a, b) => b[1].cost - a[1].cost);
          const rows: Row[] = models.map(([model, v]) => {
            const sim = simulateCost(v.usage, compare);
            return { model, cost: v.cost, tokens: v.usage.input_tokens + v.usage.output_tokens, sim, delta: sim - v.cost, baseline: model === compare || model.startsWith(compare) };
          });
          const actual = rows.reduce((a, r) => a + r.cost, 0);
          const simTotal = rows.reduce((a, r) => a + r.sim, 0);
          const totalDelta = simTotal - actual;
          const cols: Column<Row>[] = [
            { key: "model", header: "Model", render: (r) => <span className={s.mono}>{r.model.replace(/^claude-/, "")}</span> },
            { key: "tokens", header: "In + out", numeric: true, render: (r) => fmtTokens(r.tokens) },
            { key: "cost", header: plan.isSubscription ? "API-equiv cost" : "Cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
            {
              key: "vs", header: `vs ${compareLabel}`, numeric: true,
              render: (r) => r.baseline ? <span className={s.muted}>baseline</span>
                : <span className={r.delta > 0.005 ? s.bad : r.delta < -0.005 ? s.good : undefined}>{r.delta > 0 ? "+" : ""}{fmtSigned(r.delta)}</span>,
            },
          ];
          return (
            <>
              <ShareBar aria-label="Spend by model" format={fmtCost} total={actual} rows={rows.map((r) => ({ key: r.model, label: r.model.replace(/^claude-/, ""), value: r.cost, color: modelColor(r.model) }))} />
              <div className={s.sub}>Simulator</div>
              <DataTable caption="Cost per model and simulated cost on the comparison model" columns={cols} rows={rows} rowKey={(r) => r.model} />
              {!rows.every((r) => r.baseline) && (
                <div className={s.summaryRow}>
                  <span>All on {compareLabel}:</span>
                  <strong>{fmtCost(simTotal)}</strong>
                  <span className={totalDelta > 0.01 ? s.bad : totalDelta < -0.01 ? s.good : s.muted}>
                    {Math.abs(totalDelta) < 0.01 ? "about the same" : totalDelta > 0 ? `+${fmtCost(totalDelta)}` : `${fmtCost(-totalDelta)} saved`}
                  </span>
                </div>
              )}
            </>
          );
        }}
      </Loadable>
    </Card>
  );
}
