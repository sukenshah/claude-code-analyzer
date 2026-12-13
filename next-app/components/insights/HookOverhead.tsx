import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtPct, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Wall-clock time and failures added by lifecycle hooks. */
export function HookOverhead({ data, error }: SliceProps<Efficiency["hooks"]>) {
  return (
    <Card title="Hook overhead" subtitle="Lifecycle hooks fire on session and tool events; they add wall-clock time and can fail">
      <Loadable data={data} error={error} isEmpty={(d) => d.totalInvocations === 0} emptyTitle="No hook activity recorded" emptyHint="Configure hooks in settings.json to see their overhead here.">
        {(d) => (
          <dl className={s.kv}>
            <dt>Invocations</dt><dd>{d.totalInvocations.toLocaleString()}</dd>
            <dt>Errors</dt><dd className={d.totalErrors > 0 ? s.warn : undefined}>{d.totalErrors.toLocaleString()} ({fmtPct(d.errorRate, 1)})</dd>
            <dt>Total time added</dt><dd>{(d.totalDurationMs / 1000).toFixed(1)}s</dd>
            <dt>Average per invocation</dt><dd>{d.avgDurationMs.toFixed(0)} ms</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
