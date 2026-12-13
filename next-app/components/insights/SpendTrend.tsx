import type { GlobalSummary } from "@/lib/types";
import { Card, TrendSpark } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, type SliceProps } from "./shared";
import s from "./Insights.module.css";

const DAY = 86_400_000;
const shortDate = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Daily spend, last 30 days, with 7-day average, week-over-week change and a month projection. All time (ignores filters). */
export function SpendTrend({ data, error }: SliceProps<GlobalSummary>) {
  return (
    <Card span={6} title="Daily spend" subtitle="Last 30 days, all projects">
      <Loadable data={data} error={error} isEmpty={(d) => d.dailyStats.length === 0} emptyTitle="No daily data" lines={3}>
        {(d) => {
          const byDate = new Map(d.dailyStats.map((x) => [x.date, x.cost]));
          const now = Date.now();
          const day = (back: number) => new Date(now - back * DAY).toISOString().slice(0, 10);
          const days = Array.from({ length: 30 }, (_, i) => day(29 - i));
          const values = days.map((x) => byDate.get(x) ?? 0);
          const sum = (from: number, n: number) => Array.from({ length: n }, (_, i) => byDate.get(day(from + i)) ?? 0).reduce((a, v) => a + v, 0);
          const last7 = sum(0, 7), prev7 = sum(7, 7);
          const wow = prev7 > 0 ? ((last7 - prev7) / prev7) * 100 : null;
          const dt = new Date();
          const daysInMonth = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
          const monthSoFar = d.dailyStats.filter((x) => x.date.startsWith(dt.toISOString().slice(0, 7))).reduce((a, x) => a + x.cost, 0);
          const projected = (monthSoFar / Math.max(1, dt.getUTCDate())) * daysInMonth;
          return (
            <>
              <TrendSpark label="Daily spend, last 30 days" values={values} captions={[shortDate(days[0]!), `~${fmtCost(values.reduce((a, v) => a + v, 0) / 30)}/day avg`, shortDate(days[29]!)]} />
              <dl className={s.kv} style={{ marginTop: "var(--sp-4)" }}>
                <dt>7-day average</dt><dd>{fmtCost(last7 / 7)}/day</dd>
                <dt>Vs previous week</dt><dd className={wow !== null && wow > 5 ? s.warn : undefined}>{wow === null ? "n/a" : `${wow > 0 ? "+" : ""}${wow.toFixed(0)}%`}</dd>
                <dt>Projected this month</dt><dd>{fmtCost(projected)}</dd>
              </dl>
            </>
          );
        }}
      </Loadable>
    </Card>
  );
}
