import type { Efficiency } from "./shared";
import { Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtPct, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Row = NonNullable<Efficiency["permissionModes"]>["rows"][number];

/** Spend and active time per permission mode (each turn attributed to the mode active at its timestamp). */
export function PermissionModeSpend({ data, error }: SliceProps<Efficiency["permissionModes"]>) {
  const cols: Column<Row>[] = [
    { key: "m", header: "Mode", render: (r) => <span className={s.mono}>{r.mode}</span> },
    { key: "t", header: "Turns", numeric: true, render: (r) => r.turns.toLocaleString() },
    { key: "s", header: "Sessions", numeric: true, render: (r) => r.sessions.toLocaleString() },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
    { key: "sh", header: "Share", numeric: true, render: (r) => fmtPct(r.costShare * 100) },
    { key: "a", header: "Active time", numeric: true, render: (r) => `${(r.activeMs / 3_600_000).toFixed(1)}h` },
  ];
  return (
    <Card
      title="Spend by permission mode"
      subtitle="Turn cost goes to the mode active at its timestamp"
      meta={data ? `${data.totalChanges} mode changes in ${data.sessionsWithChanges} sessions` : undefined}
    >
      <Loadable data={data} error={error} isEmpty={(d) => d.rows.length === 0} emptyTitle="No permission-mode data">
        {(d) => <DataTable caption="Spend by permission mode" columns={cols} rows={d.rows} rowKey={(r) => r.mode} />}
      </Loadable>
    </Card>
  );
}
