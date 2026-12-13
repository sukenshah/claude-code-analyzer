"use client";

import { useState } from "react";
import type { Efficiency } from "./shared";
import { Card, EmptyState, Heatmap, Segmented } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, type SliceProps } from "./shared";

type Metric = "cost" | "turns" | "prompts";
const OPTIONS: { value: Metric; label: string }[] = [
  { value: "cost", label: "Spend" },
  { value: "turns", label: "Turns" },
  { value: "prompts", label: "Prompts" },
];

/** Hour x weekday (UTC) heatmap of spend, turns or prompts; replaces the old weekday and hour bar cards. */
export function ActivityHeatmap({ data, error }: SliceProps<Efficiency["hourWeekday"]>) {
  const [metric, setMetric] = useState<Metric>("cost");
  const label = OPTIONS.find((o) => o.value === metric)!.label.toLowerCase();
  return (
    <Card
      title="Activity by hour and weekday"
      subtitle="Stronger colour = more. All times UTC."
      meta={<Segmented size="small" aria-label="Heatmap metric" options={OPTIONS} value={metric} onChange={setMetric} />}
    >
      <Loadable data={data} error={error} lines={6}>
        {(d) => {
          const values = d.map((row) => row.map((c) => c[metric]));
          if (!values.flat().some((v) => v > 0)) return <EmptyState compact title="No activity in this range" />;
          return (
            <Heatmap
              label={`${label} by weekday and hour (UTC)`}
              values={values}
              format={metric === "cost" ? fmtCost : (v) => `${v.toLocaleString()} ${metric}`}
              describe={(wd, h) => {
                const c = d[wd]![h]!;
                const parts = [metric !== "turns" && `${c.turns.toLocaleString()} turns`, metric !== "prompts" && `${c.prompts.toLocaleString()} prompts`, metric !== "cost" && fmtCost(c.cost)].filter(Boolean);
                return parts.join(" · ");
              }}
              note="UTC"
            />
          );
        }}
      </Loadable>
    </Card>
  );
}
