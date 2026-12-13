import Link from "next/link";
import type { SubagentAnalytics as Analytics, SubagentInfo } from "@claude-analyzer/analyzer";
import { Badge, Card, DataTable, EmptyState, Grid, Skeleton, type Column } from "@/components/ui";
import { fmtCost, sessionHref, shortId, type SliceProps } from "./insights/shared";
import s from "./insights/Insights.module.css";

type TypeRow = Analytics["byAgentType"][number];
type ModelRow = Analytics["byRequestedModel"][number];

/** Subagent spend by type, requested vs actual model, and the costliest agents (from agent-<id>.meta.json). */
export function SubagentAnalytics({ data, error }: SliceProps<Analytics>) {
  const typeCols: Column<TypeRow>[] = [
    { key: "t", header: "Type", render: (t) => <span className={s.mono}>{t.agentType}</span> },
    { key: "n", header: "Agents", numeric: true, render: (t) => t.count.toLocaleString() },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (t) => fmtCost(t.cost) },
    { key: "a", header: "Avg", numeric: true, render: (t) => fmtCost(t.avgCost) },
  ];
  const modelCols: Column<ModelRow>[] = [
    { key: "m", header: "Requested", render: (m) => <span className={s.mono}>{m.requestedModel}</span> },
    { key: "n", header: "Agents", numeric: true, render: (m) => m.count.toLocaleString() },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (m) => fmtCost(m.cost) },
    {
      key: "r", header: "Ran on", truncate: true,
      render: (m) => <span className={s.mono}>{Object.entries(m.actualModels).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.replace("claude-", "")} x${v}`).join(", ") || "no turns"}</span>,
    },
  ];
  const topCols: Column<SubagentInfo>[] = [
    { key: "d", header: "Description", truncate: true, render: (a) => a.description ?? "(no description)" },
    { key: "t", header: "Type", render: (a) => <span className={s.mono}>{a.agentType}</span> },
    { key: "m", header: "Requested", render: (a) => <>{a.requestedModel ? <span className={s.mono}>{a.requestedModel}</span> : "n/a"}{a.modelMismatch && <> <Badge tone="warn">mismatch</Badge></>}</> },
    { key: "s", header: "Session", render: (a) => <Link className={`${s.link} ${s.mono}`} href={sessionHref(a.sessionId)}>{shortId(a.sessionId)}</Link> },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (a) => fmtCost(a.cost) },
  ];

  if (error) return <Card><EmptyState error title="Could not load subagents">{error}</EmptyState></Card>;
  if (!data) return <Grid><Card span={6} title="By agent type"><Skeleton lines={4} height={18} /></Card><Card span={6} title="Requested vs model used"><Skeleton lines={4} height={18} /></Card></Grid>;
  if (data.total === 0) return <Card title="Subagents"><EmptyState compact title="No subagents found">Subagent metadata files appear once Claude Code spawns task agents.</EmptyState></Card>;
  return (
    <Grid>
      <Card span={6} title="By agent type" subtitle="All time">
        <DataTable caption="Subagent cost by type" columns={typeCols} rows={data.byAgentType} rowKey={(t) => t.agentType} />
      </Card>
      <Card span={6} title="Requested model vs model used" subtitle="A mismatch means the requested model is absent from the models the agent ran on">
        <DataTable caption="Requested vs actual subagent model" columns={modelCols} rows={data.byRequestedModel} rowKey={(m) => m.requestedModel} />
      </Card>
      <Card span={12} title="Most expensive agents" meta={`Top ${data.topAgents.length}`}>
        <DataTable caption="Most expensive subagents" columns={topCols} rows={data.topAgents} rowKey={(a) => `${a.sessionId}-${a.agentId}`} />
      </Card>
    </Grid>
  );
}
