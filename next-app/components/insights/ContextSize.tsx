import Link from "next/link";
import type { Efficiency } from "./shared";
import { Card, CardDivider, DataTable, KpiCard, KpiRow, ShareBar, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtPct, fmtTokens, sessionHref, shortId, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Bucket = Efficiency["context"]["buckets"][number];
type Top = Efficiency["context"]["topSessions"][number];

/** (For Context & Memory) Cost per turn by context-size bucket, plus the sessions with the largest peak context. */
export function ContextSize({ data, error }: SliceProps<Efficiency["context"]>) {
  const topCols: Column<Top>[] = [
    { key: "s", header: "Session", render: (r) => <Link className={`${s.link} ${s.mono}`} href={sessionHref(r.sessionId)}>{shortId(r.sessionId)}</Link> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "k", header: "Peak context", numeric: true, render: (r) => fmtTokens(r.peakTokens) },
    { key: "t", header: "Turns", numeric: true, render: (r) => r.turns.toLocaleString() },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
  ];
  return (
    <Card title="Context size" subtitle="Cost per turn grows with context; /clear or /compact when a session reaches the expensive buckets">
      <Loadable data={data} error={error} isEmpty={(d) => !d.buckets?.some((b: Bucket) => b.turns > 0)} emptyTitle="No context data">
        {(d) => {
          const buckets = d.buckets.filter((b) => b.turns > 0);
          return (
            <>
              <KpiRow aria-label="Context size">
                <KpiCard label="Median context" value={fmtTokens(d.medianTokens ?? 0)} />
                <KpiCard label="p90 context" value={fmtTokens(d.p90Tokens ?? 0)} />
                <KpiCard label="Max context" value={fmtTokens(d.maxTokens ?? 0)} />
                <KpiCard label="Cache-read cost" value={fmtCost(d.cacheReadCost ?? 0)} sub={`${fmtPct((d.cacheReadCostShare ?? 0) * 100)} of total spend`} />
              </KpiRow>
              <div className={s.sub}>Average cost per turn by context size</div>
              <ShareBar aria-label="Average cost per turn by context size" showPct={false} format={fmtCost}
                rows={buckets.map((b) => ({ key: b.label, label: `${b.label} · ${b.turns.toLocaleString()} turns`, value: b.avgCostPerTurn ?? 0 }))} />
              {(d.topSessions?.length ?? 0) > 0 && (
                <>
                  <CardDivider />
                  <div className={s.sub}>Top sessions by peak context</div>
                  <DataTable caption="Top sessions by peak context" columns={topCols} rows={d.topSessions} rowKey={(r) => r.sessionId} />
                </>
              )}
            </>
          );
        }}
      </Loadable>
    </Card>
  );
}
