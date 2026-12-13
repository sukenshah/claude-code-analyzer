import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtPct, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Data = { permissions: Efficiency["permissions"]; bashHealth: Efficiency["bashHealth"] };

/** Permission decisions (auto / manual / rejected) and Bash timeouts and oversized outputs. */
export function PermissionsBashHealth({ data, error }: SliceProps<Data>) {
  return (
    <Card title="Permissions and Bash health" subtitle="How often you are asked, and how Bash calls end">
      <Loadable data={data} error={error} isEmpty={(d) => d.permissions.total === 0 && d.bashHealth.calls === 0} emptyTitle="No permission or Bash activity">
        {(d) => (
          <div className={s.two}>
            <div>
              <div className={s.sub}>Permission decisions</div>
              <dl className={s.kv}>
                <dt>Total</dt><dd>{d.permissions.total.toLocaleString()}</dd>
                <dt>Auto-approved</dt><dd>{d.permissions.autoApproved.toLocaleString()}</dd>
                <dt>Manually approved</dt><dd>{d.permissions.manualApproved.toLocaleString()} ({fmtPct(d.permissions.manualRate ?? 0, 1)})</dd>
                <dt>Rejected</dt><dd className={d.permissions.rejected > 0 ? s.warn : undefined}>{d.permissions.rejected.toLocaleString()}</dd>
              </dl>
            </div>
            <div>
              <div className={s.sub}>Bash</div>
              <dl className={s.kv}>
                <dt>Calls</dt><dd>{d.bashHealth.calls.toLocaleString()}</dd>
                <dt>Timeouts</dt><dd className={d.bashHealth.timeouts > 0 ? s.warn : undefined}>{d.bashHealth.timeouts.toLocaleString()} ({fmtPct(d.bashHealth.timeoutRate ?? 0, 1)})</dd>
                <dt>Output too large to keep inline</dt><dd>{d.bashHealth.largeOutputs.toLocaleString()}</dd>
              </dl>
            </div>
          </div>
        )}
      </Loadable>
    </Card>
  );
}
