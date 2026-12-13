"use client";

import { useState, useEffect } from "react";
import Link from "next/link";

interface Row {
  sessionId: string;
  projectName: string;
  title: string | null;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
  unreportedTailCost: number;
}

interface Reconciliation {
  sessionsCompared: number;
  sessionsWithoutReport: number;
  computedCost: number;
  reportedCost: number;
  delta: number;
  deltaPct: number;
  unreportedTailCost: number;
  driftThresholdPct: number;
  byModel: Array<{ model: string; computedCost: number; reportedCost: number; delta: number; deltaPct: number }>;
  sessions: Row[];
  driftingSessions: Row[];
}

function fmtCost(n: number): string {
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a > 0 && a < 0.005) return `${sign}<$0.01`;
  return `${sign}$${a.toFixed(2)}`;
}

function fmtDelta(pct: number): string {
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

/** Our computed cost vs Claude Code's self-reported cost (cost-state records). */
export function CostReconciliation() {
  const [data, setData] = useState<Reconciliation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/reconciliation")
      .then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setData(d)))
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <section className="card">
      <h2>Cost Reconciliation</h2>
      <p className="section-desc">
        This analyzer prices each logged turn from its tokens. Claude Code also records its own running cost
        per session. Comparing the two validates the pricing table. Claude Code&apos;s figure also covers
        requests that never reach the transcript (titles, classifiers, side queries).
      </p>
      {error && <p className="method-note">Could not load: {error}</p>}
      {!error && !data && <p className="method-note">Loading…</p>}
      {data && data.sessionsCompared === 0 && (
        <p className="method-note">
          No session has a Claude Code cost report yet ({data.sessionsWithoutReport} without one). Older
          Claude Code versions don&apos;t write them.
        </p>
      )}
      {data && data.sessionsCompared > 0 && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-value">{fmtDelta(data.deltaPct)}</span>
              <span className="stat-label">Drift (computed vs reported)</span>
              <span className="stat-sub">{fmtCost(data.computedCost)} vs {fmtCost(data.reportedCost)}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{data.sessionsCompared}</span>
              <span className="stat-label">Sessions compared</span>
              <span className="stat-sub">{data.sessionsWithoutReport} without a report</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{fmtCost(data.unreportedTailCost)}</span>
              <span className="stat-label">Not yet reported</span>
              <span className="stat-sub">turns after the last report, excluded</span>
            </div>
          </div>

          <table className="table">
            <thead>
              <tr><th>Model</th><th>Computed</th><th>Reported</th><th>Drift</th></tr>
            </thead>
            <tbody>
              {data.byModel.map((m) => (
                <tr key={m.model}>
                  <td className="mono">{m.model}</td>
                  <td>{fmtCost(m.computedCost)}</td>
                  <td>{fmtCost(m.reportedCost)}</td>
                  <td>{fmtDelta(m.deltaPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Sessions drifting more than {data.driftThresholdPct}%</h3>
          {data.driftingSessions.length === 0 ? (
            <p className="method-note">None.</p>
          ) : (
            <table className="table">
              <thead>
                <tr><th>Session</th><th>Project</th><th>Computed</th><th>Reported</th><th>Drift</th></tr>
              </thead>
              <tbody>
                {data.driftingSessions.map((s) => (
                  <tr key={s.sessionId}>
                    <td>
                      <Link href={`/session/${encodeURIComponent(s.sessionId)}`} className="project-link">
                        {s.title ?? s.sessionId.slice(0, 8)}
                      </Link>
                    </td>
                    <td>{s.projectName}</td>
                    <td>{fmtCost(s.computedCost)}</td>
                    <td>{fmtCost(s.reportedCost)}</td>
                    <td>{fmtDelta(s.deltaPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
