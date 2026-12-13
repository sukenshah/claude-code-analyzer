"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import type { SubagentInfo } from "@/lib/types";

interface Analytics {
  total: number;
  totalCost: number;
  byAgentType: Array<{ agentType: string; count: number; cost: number; avgCost: number }>;
  byRequestedModel: Array<{ requestedModel: string; count: number; cost: number; actualModels: Record<string, number> }>;
  mismatches: { count: number; cost: number };
  noFinishedFlag: { count: number; cost: number };
  byShape: Record<string, number>;
  pickedEffortModel: Record<string, number>;
  topAgents: SubagentInfo[];
}

function fmtCost(n: number): string {
  if (n > 0 && n < 0.005) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

/** Subagent spend by type and requested vs actual model, from agent-<id>.meta.json. */
export function SubagentAnalytics() {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/subagents")
      .then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setData(d)))
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <section className="card">
      <h2>Subagent Analytics</h2>
      <p className="section-desc">
        Each subagent has a metadata file recording its type, description and requested model. A mismatch means the
        requested model does not appear among the models the agent actually ran on. &quot;No finished flag&quot; means the
        metadata lacks <code>finished: true</code>; that is unknown (older Claude Code or an agent that never finished), not a failure.
      </p>
      {error && <p className="method-note">Could not load: {error}</p>}
      {!error && !data && <p className="method-note">Loading…</p>}
      {data && data.total === 0 && <p className="method-note">No subagents found.</p>}
      {data && data.total > 0 && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-value">{data.total}</span>
              <span className="stat-label">Subagents</span>
              <span className="stat-sub">{Object.entries(data.byShape).map(([k, v]) => `${k} ${v}`).join(", ")}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{fmtCost(data.totalCost)}</span>
              <span className="stat-label">Total subagent cost</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{data.mismatches.count}</span>
              <span className="stat-label">Model mismatches</span>
              <span className="stat-sub">{fmtCost(data.mismatches.cost)}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{data.noFinishedFlag.count}</span>
              <span className="stat-label">No finished flag</span>
              <span className="stat-sub">{fmtCost(data.noFinishedFlag.cost)}</span>
            </div>
          </div>

          <h3>By agent type</h3>
          <table className="table">
            <thead><tr><th>Type</th><th>Agents</th><th>Cost</th><th>Avg</th></tr></thead>
            <tbody>
              {data.byAgentType.map((t) => (
                <tr key={t.agentType}>
                  <td className="mono">{t.agentType}</td>
                  <td>{t.count}</td>
                  <td>{fmtCost(t.cost)}</td>
                  <td>{fmtCost(t.avgCost)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Requested model vs model used</h3>
          <table className="table">
            <thead><tr><th>Requested</th><th>Agents</th><th>Cost</th><th>Ran on (agents)</th></tr></thead>
            <tbody>
              {data.byRequestedModel.map((m) => (
                <tr key={m.requestedModel}>
                  <td className="mono">{m.requestedModel}</td>
                  <td>{m.count}</td>
                  <td>{fmtCost(m.cost)}</td>
                  <td className="mono">
                    {Object.entries(m.actualModels).sort((a, b) => b[1] - a[1])
                      .map(([k, v]) => `${k.replace("claude-", "")} ×${v}`).join(", ") || "no turns"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Most expensive agents</h3>
          <table className="table">
            <thead><tr><th>Description</th><th>Type</th><th>Requested</th><th>Session</th><th>Cost</th></tr></thead>
            <tbody>
              {data.topAgents.map((a) => (
                <tr key={`${a.sessionId}-${a.agentId}`}>
                  <td>{(a.description ?? "(no description)").slice(0, 70)}</td>
                  <td className="mono">{a.agentType}</td>
                  <td className="mono">{a.requestedModel ?? "-"}{a.modelMismatch ? " ⚠" : ""}</td>
                  <td>
                    <Link href={`/session/${encodeURIComponent(a.sessionId)}`} className="project-link">
                      {a.sessionId.slice(0, 8)}
                    </Link>
                  </td>
                  <td>{fmtCost(a.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
