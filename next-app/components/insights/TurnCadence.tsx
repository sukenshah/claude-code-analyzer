import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtSec, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Gap between consecutive main turns in a session (gaps over 30 minutes excluded as session breaks). */
export function TurnCadence({ data, error }: SliceProps<Efficiency["cadence"]>) {
  return (
    <Card span={6} title="Turn cadence" subtitle="Inferred from timestamps; gaps over 30 minutes are session breaks">
      <Loadable data={data} error={error} isEmpty={(d) => d.sampleCount === 0} emptyTitle="No turn gaps measured" lines={3}>
        {(d) => (
          <dl className={s.kv}>
            <dt>Median gap</dt><dd>{fmtSec(d.medianGapSec)}</dd>
            <dt>p90 gap</dt><dd>{fmtSec(d.p90GapSec)}</dd>
            <dt>Gaps measured</dt><dd>{d.sampleCount.toLocaleString()}</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
