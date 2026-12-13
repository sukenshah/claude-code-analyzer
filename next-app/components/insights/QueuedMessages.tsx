import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import type { SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Messages typed while Claude was still working (an impatience / parallel-intent signal). */
export function QueuedMessages({ data, error }: SliceProps<Efficiency["queue"]>) {
  return (
    <Card span={6} title="Queued messages" subtitle="Typed while Claude was busy">
      <Loadable data={data} error={error} isEmpty={(d) => d.totalQueued === 0 && d.systemMessages === 0 && d.absorbedMidTurn === 0} emptyTitle="Nothing queued" emptyHint="You have not typed ahead while Claude was working." lines={3}>
        {(d) => (
          <dl className={s.kv}>
            <dt>Typed by you</dt><dd>{d.totalQueued.toLocaleString()} in {d.sessionsWithQueue.toLocaleString()} sessions</dd>
            <dt>System messages</dt><dd>{d.systemMessages.toLocaleString()}</dd>
            <dt>Absorbed mid-turn (steering)</dt><dd>{d.absorbedMidTurn.toLocaleString()}</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
