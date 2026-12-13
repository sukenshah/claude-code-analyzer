"use client";

import Link from "next/link";
import { Badge, Callout, Card, CardDivider, DataTable, EmptyState, Grid, KpiCard, KpiRow, ShareBar, Skeleton, type Column } from "@/components/ui";
import { useApi } from "@/hooks/useRefresh";
import { Loadable } from "../insights/Loadable";
import { kv, ks } from "../insights/kpi";
import { fmtCost, fmtPct, fmtTokens } from "../insights/shared";
import s from "./CompactionTab.module.css";

interface QualityGroup { count: number; avgTokensLost: number; avgReattachedFiles: number; avgReattachedTokens: number; avgRefs: number; avgPostCost: number; avgRebuildCost: number }
interface QualityRow { sessionId: string; projectName: string; timestamp: string; idle: boolean; reattachedFiles: number; reattachedTokens: number; reattachedRefs: number; postTurns: number; postCost: number; rebuildCost: number }
interface ProjectRow { projectName: string; projectKey: string; compactionCount: number; sessionsWithCompaction: number; totalSessions: number; totalTokensLost: number; avgTokensLostPerCompaction: number; avgCompactedSessionCost: number; avgNonCompactedSessionCost: number; totalCost: number }
interface CompactionData {
  quality?: { total: number; idle: QualityGroup; midWork: QualityGroup; top: QualityRow[] };
  globalStats: { totalCompactions: number; totalSessionsWithCompaction: number; totalSessions: number; totalTokensLost: number; avgTokensLostPerCompaction: number; triggerCounts: Record<string, number> };
  costComparison: { avgCompactedSessionCost: number; avgNonCompactedSessionCost: number; compactedSessionCount: number; nonCompactedSessionCount: number };
  projectBreakdown: ProjectRow[];
}

const when = (ts: string) => ts.slice(0, 16).replace("T", " ");

/** /context, Compaction tab. Data: /api/compaction (all time). */
export function CompactionTab() {
  const { data, error } = useApi<CompactionData>("/api/compaction");
  const g = data?.globalStats;
  const q = data?.quality;
  const empty = !!g && g.totalCompactions === 0;
  const manual = g ? (g.triggerCounts.manual ?? 0) : 0;
  const idleCount = q?.idle.count ?? 0;
  const idlePct = g && g.totalCompactions > 0 ? (idleCount / g.totalCompactions) * 100 : 0;

  const topCols: Column<QualityRow>[] = [
    { key: "t", header: "Time", render: (r) => when(r.timestamp) },
    { key: "p", header: "Project", truncate: true, render: (r) => <Link className={s.link} href={`/session/${encodeURIComponent(r.sessionId)}`}>{r.projectName}</Link> },
    { key: "k", header: "Type", render: (r) => <Badge tone={r.idle ? "accent" : "warn"}>{r.idle ? "Idle" : "Mid-work"}</Badge> },
    { key: "f", header: "Files re-attached / refs", numeric: true, render: (r) => `${r.reattachedFiles} (${fmtTokens(r.reattachedTokens)}) / ${r.reattachedRefs}` },
    { key: "rb", header: "Rebuild cost", numeric: true, render: (r) => fmtCost(r.rebuildCost) },
    { key: "pc", header: "Post-compaction cost", numeric: true, strong: true, render: (r) => fmtCost(r.postCost) },
  ];
  const groupCols: Column<{ label: string; tone: "accent" | "warn"; g: QualityGroup }>[] = [
    { key: "k", header: "Kind", render: (r) => <Badge tone={r.tone}>{r.label}</Badge> },
    { key: "n", header: "Count", numeric: true, render: (r) => r.g.count.toLocaleString() },
    { key: "l", header: "Avg lost", numeric: true, render: (r) => fmtTokens(r.g.avgTokensLost) },
    { key: "f", header: "Files re-attached", numeric: true, render: (r) => r.g.avgReattachedFiles.toFixed(1) },
    { key: "sz", header: "Re-attached size", numeric: true, render: (r) => fmtTokens(r.g.avgReattachedTokens) },
    { key: "r", header: "Refs", numeric: true, render: (r) => r.g.avgRefs.toFixed(1) },
    { key: "rb", header: "Rebuild cost", numeric: true, render: (r) => fmtCost(r.g.avgRebuildCost) },
    { key: "pc", header: "Next-turns cost", numeric: true, strong: true, render: (r) => fmtCost(r.g.avgPostCost) },
  ];
  const projCols: Column<ProjectRow>[] = [
    { key: "p", header: "Project", truncate: true, render: (r) => <Link className={s.link} href={`/project/${encodeURIComponent(r.projectKey)}`}>{r.projectName}</Link> },
    { key: "c", header: "Compactions", numeric: true, render: (r) => r.compactionCount.toLocaleString() },
    { key: "s", header: "Sessions compacted", numeric: true, render: (r) => `${r.sessionsWithCompaction}/${r.totalSessions}` },
    { key: "l", header: "Tokens lost", numeric: true, render: (r) => fmtTokens(r.totalTokensLost) },
    { key: "a", header: "Avg lost", numeric: true, render: (r) => fmtTokens(r.avgTokensLostPerCompaction) },
    { key: "cc", header: "Compacted vs clean", numeric: true, strong: true, render: (r) => {
      if (r.avgCompactedSessionCost <= 0) return "n/a";
      if (r.avgNonCompactedSessionCost <= 0) return `${fmtCost(r.avgCompactedSessionCost)} (all compacted)`;
      return `${fmtCost(r.avgCompactedSessionCost)} vs ${fmtCost(r.avgNonCompactedSessionCost)}`;
    } },
  ];

  const cc = data?.costComparison;
  const mult = cc && cc.avgNonCompactedSessionCost > 0 ? cc.avgCompactedSessionCost / cc.avgNonCompactedSessionCost : null;
  const triggers = g ? Object.entries(g.triggerCounts).sort((a, b) => b[1] - a[1]) : [];

  return (
    <>
      <KpiRow>
        <KpiCard label="Compactions" value={kv(g, (d) => d.totalCompactions.toLocaleString(), error)} sub={ks(g, (d) => `across ${d.totalSessionsWithCompaction} of ${d.totalSessions} sessions`)} />
        <KpiCard label="Auto / manual" value={kv(g, (d) => `${(d.totalCompactions - manual).toLocaleString()} / ${manual.toLocaleString()}`, error)} sub={ks(g, (d) => (d.totalCompactions > 0 ? `${fmtPct(((d.totalCompactions - manual) / d.totalCompactions) * 100)} automatic` : "none yet"))} />
        <KpiCard label="Idle compactions" value={kv(data, () => idleCount.toLocaleString(), error)} sub={ks(data, () => (q && g ? `${fmtPct(idlePct)} of all · ${q.midWork.count} mid-work` : "no quality data"))} />
        <KpiCard label="Tokens lost" value={kv(g, (d) => fmtTokens(d.totalTokensLost), error)} sub={ks(g, (d) => `avg ${fmtTokens(d.avgTokensLostPerCompaction)} per compaction`)} />
      </KpiRow>

      {error && <Card><EmptyState error title="Could not load">{error}</EmptyState></Card>}
      {!error && !data && <Card><Skeleton lines={6} height={18} /></Card>}
      {empty && <Card><EmptyState title="No compactions recorded">Sessions have stayed within the context window so far.</EmptyState></Card>}

      {data && g && !empty && (
        <div className={s.stack}>
          {q && q.total > 0 && g.totalCompactions > 0 && (
            <Callout tone="info" title={`Idle compactions: you were away before the cache expired (${idleCount} of ${g.totalCompactions}, ${fmtPct(idlePct)})`}>
              Running /compact before a break lets the rebuild happen once, on your terms.
              {" "}Idle rebuilds cost about {fmtCost(q.idle.avgRebuildCost)} versus {fmtCost(q.midWork.avgRebuildCost)} mid-work.
            </Callout>
          )}

          <Grid>
            <Card span={7} title="Compacted vs clean sessions" subtitle="Average session cost; compacted sessions are also the longest, so cost is not caused by compaction alone">
              {cc && (
                <div className={s.compare}>
                  <div className={s.block}>
                    <div className={s.blockLabel}>Compacted</div>
                    <div className={s.blockValue}>{fmtCost(cc.avgCompactedSessionCost)}</div>
                    <div className={s.blockSub}>avg · {cc.compactedSessionCount} sessions</div>
                  </div>
                  <div className={s.vs}>{mult !== null && <span className={mult > 1.1 ? s.worse : undefined}>{mult > 1.01 ? `${mult.toFixed(1)}x more` : "about the same"}</span>}</div>
                  <div className={s.block}>
                    <div className={s.blockLabel}>Clean</div>
                    <div className={s.blockValue}>{cc.nonCompactedSessionCount > 0 ? fmtCost(cc.avgNonCompactedSessionCost) : "n/a"}</div>
                    <div className={s.blockSub}>{cc.nonCompactedSessionCount > 0 ? `avg · ${cc.nonCompactedSessionCount} sessions` : "every session compacted"}</div>
                  </div>
                </div>
              )}
            </Card>
            <Card span={5} title="Triggers" subtitle={`${g.totalCompactions} compactions`}>
              <ShareBar aria-label="Compactions by trigger" rows={triggers.map(([k, n]) => ({ key: k, label: <span className={s.mono}>{k}</span>, value: n }))} />
              {q && q.total > 0 && (
                <>
                  <CardDivider />
                  <ShareBar aria-label="Idle versus mid-work" rows={[
                    { key: "idle", label: "Idle", value: q.idle.count, color: "var(--m1)" },
                    { key: "mid", label: "Mid-work", value: q.midWork.count, color: "var(--m4)" },
                  ]} />
                </>
              )}
            </Card>
          </Grid>

          {q && q.total > 0 && (
            <Card title="Compaction quality" subtitle="Idle = compacted while you were away, before the prompt cache expired. Next-turns = first 3 main turns after; rebuild = cache-write cost of the first. Refs are path-only re-attachments (no size recorded).">
              <DataTable caption="Compaction quality by kind" columns={groupCols} rows={[{ label: "Idle", tone: "accent" as const, g: q.idle }, { label: "Mid-work", tone: "warn" as const, g: q.midWork }]} rowKey={(r) => r.label} />
              <div className={s.sub}>Costliest post-compaction windows</div>
              <DataTable caption="Costliest post-compaction windows" columns={topCols} rows={q.top} rowKey={(r) => `${r.sessionId}-${r.timestamp}`} />
            </Card>
          )}

          <Card title="Projects by compaction frequency" subtitle="All time">
            <Loadable data={data.projectBreakdown} isEmpty={(d) => d.length === 0} emptyTitle="No projects">
              {(d) => <DataTable caption="Projects by compaction frequency" columns={projCols} rows={d} rowKey={(r) => r.projectKey} />}
            </Loadable>
          </Card>
        </div>
      )}
    </>
  );
}
