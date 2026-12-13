"use client";

import { useEffect, useState } from "react";
import { api, fmtCost, fmtTokens } from "@/lib/api";
import type { LongTermHistory as History } from "@/lib/types";

const SRC_LABEL = { "stats-cache": "stats cache", jsonl: "JSONL", both: "both" } as const;

export function LongTermHistory() {
  const [h, setH] = useState<History | null>(null);
  useEffect(() => { api.longTermHistory().then(setH).catch(() => {}); }, []);
  if (!h || !h.available || h.days.length === 0) return null;

  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <h2>Long-term History</h2>
      <p className="muted" style={{ fontSize: 12 }}>
        {h.firstDate} to {h.lastDate} · {h.statsOnlyDays} days only in Claude Code&apos;s stats cache (older than JSONL logs),
        {" "}{h.bothDays} in both, {h.jsonlOnlyDays} JSONL only. Stats-cache days have tokens and activity but no cost.
      </p>
      <table className="table">
        <thead>
          <tr><th>Month</th><th>Tokens (in+out)</th><th>Cost (JSONL days)</th><th>Days</th><th>Stats-cache only</th></tr>
        </thead>
        <tbody>
          {h.months.map((m) => (
            <tr key={m.month}>
              <td>{m.month}</td>
              <td>{fmtTokens(m.tokens)}</td>
              <td>{m.cost > 0 ? fmtCost(m.cost) : "—"}</td>
              <td>{m.days}</td>
              <td>{m.statsOnlyDays || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details style={{ marginTop: 8 }}>
        <summary>Daily rows</summary>
        <table className="table">
          <thead><tr><th>Date</th><th>Source</th><th>Tokens</th><th>Cost</th><th>Messages</th><th>Sessions</th></tr></thead>
          <tbody>
            {[...h.days].reverse().map((d) => (
              <tr key={d.date}>
                <td>{d.date}</td><td>{SRC_LABEL[d.source]}</td><td>{fmtTokens(d.tokens)}</td>
                <td>{d.cost !== undefined ? fmtCost(d.cost) : "—"}</td>
                <td>{d.messageCount ?? "—"}</td><td>{d.sessionCount ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
