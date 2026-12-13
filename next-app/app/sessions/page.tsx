"use client";

import Link from "next/link";
import { useFilters } from "@/hooks/useFilters";
import { useAllSessions, promptCount } from "@/hooks/useSessions";
import { PageHeader, Card, DataTable, EmptyState, Skeleton, Badge, type Column } from "@/components/ui";
import type { SessionSummary } from "@/lib/types";

const fmtUsd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

const columns: Column<SessionSummary>[] = [
  { key: "title", header: "Session", truncate: true, render: (x) => <Link href={`/session/${encodeURIComponent(x.sessionId)}`}>{x.meta.aiTitle ?? `${x.sessionId.slice(0, 8)}…`}</Link> },
  { key: "project", header: "Project", render: (x) => <Link href={`/project/${encodeURIComponent(x.projectKey)}`}>{x.projectName}</Link> },
  { key: "last", header: "Last active", render: (x) => fmtWhen(x.lastTimestamp) },
  { key: "turns", header: "Turns", numeric: true, render: (x) => x.turnCount.toLocaleString() },
  { key: "prompts", header: "Prompts", numeric: true, render: (x) => promptCount(x).toLocaleString() },
  { key: "subagents", header: "Subagents", numeric: true, render: (x) => x.subagentCount.toLocaleString() },
  { key: "flags", header: "", render: (x) => (x.meta.limitHitCount ?? 0) > 0 ? <Badge tone="bad">{x.meta.limitHitCount} limit hits</Badge> : null },
  { key: "cost", header: "Cost", numeric: true, strong: true, render: (x) => fmtUsd(x.totalCost) },
];

// Interim list (roadmap 4.4): built from the per-project APIs until a global sessions API exists.
export default function SessionsPage() {
  const f = useFilters();
  const { sessions, error } = useAllSessions({ days: f.days, project: f.project });
  const total = sessions?.reduce((a, x) => a + x.totalCost, 0) ?? 0;
  return (
    <>
      <PageHeader title="Sessions" subtitle={sessions ? `${sessions.length} sessions · ${fmtUsd(total)}` : "Every session, newest first"} />
      <Card flush={false}>
        {error ? <EmptyState error title="Could not load sessions">{error}</EmptyState>
          : !sessions ? <Skeleton lines={6} height={20} />
          : <DataTable caption="Sessions" columns={columns} rows={sessions} rowKey={(x) => x.sessionId} empty={<EmptyState title="No sessions in this range">Try a longer range or All projects.</EmptyState>} />}
      </Card>
    </>
  );
}
