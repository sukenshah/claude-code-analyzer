import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtPct, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Sessions that changed model mid-way (a switch invalidates the prompt cache). */
export function ModelSwitching({ data, error }: SliceProps<Efficiency["modelSwitching"]>) {
  return (
    <Card span={6} title="Model switching" subtitle="Switching models mid-session invalidates the cache">
      <Loadable data={data} error={error} isEmpty={(d) => d.totalSessions === 0} emptyTitle="No sessions in this range">
        {(d) => (
          <dl className={s.kv}>
            <dt>Sessions</dt><dd>{d.totalSessions.toLocaleString()}</dd>
            <dt>Using more than one model</dt><dd>{d.sessionsWithMultipleModels.toLocaleString()} ({fmtPct(d.multiModelPct)})</dd>
            <dt>Switch events</dt><dd>{d.switchEvents.toLocaleString()}</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
