import type { Efficiency } from "./shared";
import { Card, ShareBar } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtPct, fmtTokens, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Cache-creation tokens by TTL bucket (5-minute writes cost 1.25x input, 1-hour writes 2x). */
export function EphemeralTtl({ data, error }: SliceProps<Efficiency["ephemeral"]>) {
  return (
    <Card span={6} title="Cache TTL split" subtitle="Cache-creation tokens by time-to-live bucket">
      <Loadable data={data} error={error} isEmpty={(d) => d.total5mTokens + d.total1hTokens === 0} emptyTitle="No cache writes recorded">
        {(d) => (
          <>
            <ShareBar aria-label="Cache writes by TTL" format={fmtTokens} rows={[
              { key: "5m", label: "5-minute", value: d.total5mTokens, color: "var(--m1)" },
              { key: "1h", label: "1-hour", value: d.total1hTokens, color: "var(--m2)" },
            ]} />
            <p className={s.note} style={{ marginTop: "var(--sp-3)" }}>
              {fmtPct(d.pct5m)} of writes are 5-minute. A heavier 1-hour share means longer-lived entries (cheaper for long sessions); a heavier 5-minute share churns more.
            </p>
          </>
        )}
      </Loadable>
    </Card>
  );
}
