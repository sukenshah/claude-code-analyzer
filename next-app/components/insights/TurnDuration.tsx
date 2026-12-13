import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtMs, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Wall-clock time Claude spent working on each prompt (system/turn_duration records). */
export function TurnDuration({ data, error }: SliceProps<Efficiency["turnDuration"]>) {
  return (
    <Card span={6} title="Turn duration" subtitle="Wall-clock time Claude spent working per prompt">
      <Loadable data={data} error={error} isEmpty={(d) => d.count === 0} emptyTitle="No turn-duration records" lines={3}>
        {(d) => (
          <dl className={s.kv}>
            <dt>Turns measured</dt><dd>{d.count.toLocaleString()}</dd>
            <dt>Median</dt><dd>{fmtMs(d.medianMs)}</dd>
            <dt>p90</dt><dd>{fmtMs(d.p90Ms)}</dd>
            <dt>Total agent working time</dt><dd>{fmtMs(d.totalMs)}</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
