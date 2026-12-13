"use client";

import Link from "next/link";
import type { ProjectSummary } from "@/lib/types";
import { fmtCost, fmtTokens } from "@/lib/api";
import { Card, DataTable, type Column } from "@/components/ui";
import { usePlan } from "@/hooks/usePlan";
import { Loadable } from "./Loadable";
import type { SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Projects ranked by cost with token mix and limit hits. All time. */
export function ProjectsTable({ data, error }: SliceProps<ProjectSummary[]>) {
  const { plan } = usePlan();
  const cols: Column<ProjectSummary>[] = [
    { key: "p", header: "Project", truncate: true, render: (p) => <Link className={s.link} href={`/project/${encodeURIComponent(p.projectKey)}`}>{p.projectName}</Link> },
    { key: "sessions", header: "Sessions", numeric: true, render: (p) => p.sessionCount.toLocaleString() },
    { key: "in", header: "Input", numeric: true, render: (p) => fmtTokens(p.totals.input_tokens) },
    { key: "out", header: "Output", numeric: true, render: (p) => fmtTokens(p.totals.output_tokens) },
    { key: "cr", header: "Cache read", numeric: true, render: (p) => fmtTokens(p.totals.cache_read_input_tokens) },
    { key: "cw", header: "Cache write", numeric: true, render: (p) => fmtTokens(p.totals.cache_creation_input_tokens) },
    { key: "hits", header: "Limit hits", numeric: true, render: (p) => p.limitHitCount > 0 ? <span className={s.bad}>{p.limitHitCount}</span> : "0" },
    { key: "cost", header: plan.isSubscription ? "API-equiv cost" : "Cost", numeric: true, strong: true, render: (p) => fmtCost(p.totalCost) },
  ];
  return (
    <Card title="Projects" subtitle="Ranked by cost, all time" meta={data ? `Top ${Math.min(15, data.length)} of ${data.length}` : undefined}>
      <Loadable data={data} error={error} isEmpty={(d) => d.length === 0} emptyTitle="No projects yet">
        {(d) => <DataTable caption="Projects by cost" columns={cols} rows={d.slice(0, 15)} rowKey={(p) => p.projectKey} />}
      </Loadable>
    </Card>
  );
}
