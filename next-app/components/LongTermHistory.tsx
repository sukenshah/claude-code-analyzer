"use client";

import { useEffect, useState } from "react";
import { api, fmtCost, fmtTokens } from "@/lib/api";
import type { LongTermHistory as History } from "@/lib/types";
import { Card, DataTable, type Column } from "@/components/ui";
import s from "./LongTermHistory.module.css";

const SRC_LABEL = { "stats-cache": "stats cache", jsonl: "JSONL", both: "both" } as const;

type Month = History["months"][number];
type Day = History["days"][number];

const monthCols: Column<Month>[] = [
  { key: "month", header: "Month", render: (m) => m.month },
  { key: "tokens", header: "Tokens (in+out)", numeric: true, render: (m) => fmtTokens(m.tokens) },
  { key: "cost", header: "Cost (JSONL days)", numeric: true, strong: true, render: (m) => (m.cost > 0 ? fmtCost(m.cost) : "—") },
  { key: "days", header: "Days", numeric: true, render: (m) => m.days },
  { key: "stats", header: "Stats-cache only", numeric: true, render: (m) => m.statsOnlyDays || "—" },
];

const dayCols: Column<Day>[] = [
  { key: "date", header: "Date", render: (d) => d.date },
  { key: "src", header: "Source", render: (d) => SRC_LABEL[d.source] },
  { key: "tokens", header: "Tokens", numeric: true, render: (d) => fmtTokens(d.tokens) },
  { key: "cost", header: "Cost", numeric: true, strong: true, render: (d) => (d.cost !== undefined ? fmtCost(d.cost) : "—") },
  { key: "msgs", header: "Messages", numeric: true, render: (d) => d.messageCount ?? "—" },
  { key: "sess", header: "Sessions", numeric: true, render: (d) => d.sessionCount ?? "—" },
];

export function LongTermHistory() {
  const [h, setH] = useState<History | null>(null);
  useEffect(() => { api.longTermHistory().then(setH).catch(() => {}); }, []);
  if (!h || !h.available || h.days.length === 0) return null;

  return (
    <Card title="Long-term history">
      <p className={s.note}>
        {h.firstDate} to {h.lastDate} · {h.statsOnlyDays} days only in Claude Code&apos;s stats cache (older than JSONL logs),
        {" "}{h.bothDays} in both, {h.jsonlOnlyDays} JSONL only. Stats-cache days have tokens and activity but no cost.
      </p>
      <DataTable caption="Monthly token history" columns={monthCols} rows={h.months} rowKey={(m) => m.month} />
      <details className={s.details}>
        <summary>Daily rows</summary>
        <DataTable caption="Daily token history" columns={dayCols} rows={[...h.days].reverse()} rowKey={(d) => d.date} />
      </details>
    </Card>
  );
}
