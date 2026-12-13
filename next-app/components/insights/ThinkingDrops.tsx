import Link from "next/link";
import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtTokens, prettify, sessionHref, shortId, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Kind = Efficiency["thinkingDrops"]["byChangeKind"][number];
type Top = Efficiency["thinkingDrops"]["topSessions"][number];

/** Thinking blocks dropped when the request prefix changed, and the cache rebuilds that forced. */
export function ThinkingDrops({ data, error }: SliceProps<Efficiency["thinkingDrops"]>) {
  const kindCols: Column<Kind>[] = [
    { key: "k", header: "Change kind", render: (r) => prettify(r.kind) },
    { key: "e", header: "Events", numeric: true, render: (r) => r.events.toLocaleString() },
    { key: "t", header: "Rebuilt tokens", numeric: true, render: (r) => fmtTokens(r.cacheWriteTokens) },
    { key: "c", header: "Est. waste", numeric: true, strong: true, render: (r) => fmtCost(r.estWasteCost) },
  ];
  const topCols: Column<Top>[] = [
    { key: "s", header: "Session", render: (r) => <Link className={`${s.link} ${s.mono}`} href={sessionHref(r.sessionId)}>{shortId(r.sessionId)}</Link> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "e", header: "Events", numeric: true, render: (r) => r.events.toLocaleString() },
    { key: "c", header: "Est. waste", numeric: true, strong: true, render: (r) => fmtCost(r.estWasteCost) },
  ];
  return (
    <Card title="Thinking drops and cache rebuilds" subtitle="A changed request prefix discards earlier thinking; the cached prompt is rebuilt at the cache-write price">
      <Loadable data={data} error={error} isEmpty={(d) => d.events === 0} emptyTitle="No thinking drops recorded">
        {(d) => (
          <>
            <p className={s.note}>{d.events} events in {d.sessionsAffected} sessions, {d.blocksDropped} blocks dropped, {fmtTokens(d.cacheWriteTokens)} tokens rebuilt, about {fmtCost(d.estWasteCost)} wasted.</p>
            <div className={s.two}>
              <DataTable caption="Drops by change kind" columns={kindCols} rows={d.byChangeKind} rowKey={(r) => r.kind} />
              <DataTable caption="Sessions with most drops" columns={topCols} rows={d.topSessions} rowKey={(r) => r.sessionId} />
            </div>
          </>
        )}
      </Loadable>
    </Card>
  );
}
