import Link from "next/link";
import type { CostReconciliation } from "@claude-analyzer/analyzer";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtDelta, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Short drift summary (computed vs Claude Code reported cost) that links to the Reconciliation tab. */
export function ReconciliationSummary({ data, error, href, span }: SliceProps<CostReconciliation> & { href: string; span?: number }) {
  return (
    <Card span={span} title="Cost reconciliation" subtitle="Computed vs Claude Code reported" meta={<Link className={s.link} href={href}>Details →</Link>}>
      <Loadable data={data} error={error} isEmpty={(d) => d.sessionsCompared === 0} emptyTitle="No cost reports to compare" emptyHint="Older Claude Code versions do not write them." lines={3}>
        {(d) => (
          <dl className={s.kv}>
            <dt>Drift</dt><dd className={Math.abs(d.deltaPct) > d.driftThresholdPct ? s.warn : undefined}>{fmtDelta(d.deltaPct)}</dd>
            <dt>Computed / reported</dt><dd>{fmtCost(d.computedCost)} / {fmtCost(d.reportedCost)}</dd>
            <dt>Sessions drifting over {d.driftThresholdPct}%</dt><dd>{d.driftingSessions.length}</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
