"use client";

import { useState, useEffect } from "react";
import Link from "next/link";

interface KindRow { kind: string; count: number; completed: number; failed: number; running: number; medianMs: number; p90Ms: number }
interface TaskRow { id: string; sessionId: string; projectName: string; kind: string; status: string; startTs?: string; durationMs?: number; description?: string }
interface OriginCost { prompts: number; cost: number; avgCostPerPrompt: number }
interface JobRow { key: string; name: string; schedule?: string; state?: string; enabled?: boolean; recurring?: boolean; lastRun?: string; fires: number; lastFire?: string; cost: number; inJobsDir: boolean }
interface Analytics {
  sessionsInScope: number; sessionsWithTasks: number; totalTasks: number; successRate: number | null;
  duration: { count: number; medianMs: number; p90Ms: number; totalMs: number };
  byKind: KindRow[]; taskNotificationPrompts: OriginCost; scheduledPrompts: OriginCost; totalFires: number;
  jobs: JobRow[]; tasks: TaskRow[];
}

function fmtCost(n: number): string {
  if (n > 0 && n < 0.005) return "<$0.01";
  return `$${n.toFixed(2)}`;
}
function fmtDur(ms: number): string {
  if (ms >= 60000) return `${(ms / 60000).toFixed(1)}m`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Background shell/agent tasks, scheduled fires and jobs, with the cost of the prompts they trigger. */
export function BackgroundTasks() {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/background")
      .then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setData(d)))
      .catch((e) => setError(String(e)));
  }, []);

  const empty = data && data.totalTasks === 0 && data.totalFires === 0 && data.jobs.length === 0
    && data.taskNotificationPrompts.prompts === 0 && data.scheduledPrompts.prompts === 0;

  return (
    <section className="card">
      <h2>Background tasks &amp; scheduling</h2>
      <p className="section-desc">
        Background shell and agent tasks, scheduled task fires, and jobs from ~/.claude/jobs. Cost covers the prompts
        started by task notifications and scheduled fires.
      </p>
      {error && <p className="method-note">Could not load: {error}</p>}
      {!error && !data && <p className="method-note">Loading…</p>}
      {empty && <p className="method-note">No background task or scheduled activity found.</p>}
      {data && !empty && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-value">{data.totalTasks}</span>
              <span className="stat-label">Background tasks</span>
              <span className="stat-sub">
                {data.successRate != null ? `${(data.successRate * 100).toFixed(0)}% success` : "no finished tasks"}
                {data.duration.count > 0 ? ` · median ${fmtDur(data.duration.medianMs)}, p90 ${fmtDur(data.duration.p90Ms)}` : ""}
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{fmtCost(data.taskNotificationPrompts.cost)}</span>
              <span className="stat-label">Task-notification prompts</span>
              <span className="stat-sub">{data.taskNotificationPrompts.prompts} prompts</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{fmtCost(data.scheduledPrompts.cost)}</span>
              <span className="stat-label">Scheduled prompts</span>
              <span className="stat-sub">{data.scheduledPrompts.prompts} prompts · {data.totalFires} fires</span>
            </div>
          </div>

          {data.byKind.length > 0 && (
            <table className="table">
              <thead><tr><th>Kind</th><th>Tasks</th><th>Completed</th><th>Failed</th><th>Running</th><th>Median</th><th>p90</th></tr></thead>
              <tbody>
                {data.byKind.map((k) => (
                  <tr key={k.kind}>
                    <td>{k.kind}</td><td>{k.count}</td><td>{k.completed}</td><td>{k.failed}</td><td>{k.running}</td>
                    <td>{k.medianMs ? fmtDur(k.medianMs) : "-"}</td><td>{k.p90Ms ? fmtDur(k.p90Ms) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {data.jobs.length > 0 && (
            <table className="table">
              <thead><tr><th>Job</th><th>Schedule</th><th>State</th><th>Fires</th><th>Last run</th><th>Cost</th></tr></thead>
              <tbody>
                {data.jobs.slice(0, 15).map((j) => (
                  <tr key={j.key}>
                    <td>{j.name}{!j.inJobsDir && <span className="method-note"> (log only)</span>}</td>
                    <td className="mono">{j.schedule ?? "-"}</td>
                    <td>{j.state ?? (j.recurring === false ? "one-shot" : j.recurring ? "recurring" : "-")}{j.enabled === false ? " (disabled)" : ""}</td>
                    <td>{j.fires}</td>
                    <td>{(j.lastFire ?? j.lastRun)?.slice(0, 16).replace("T", " ") ?? "-"}</td>
                    <td>{fmtCost(j.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {data.tasks.length > 0 && (
            <table className="table">
              <thead><tr><th>Recent task</th><th>Kind</th><th>Status</th><th>Duration</th><th>Started</th></tr></thead>
              <tbody>
                {data.tasks.slice(0, 15).map((t) => (
                  <tr key={`${t.sessionId}-${t.id}`}>
                    <td>
                      {t.description ?? <span className="mono">{t.id.slice(0, 8)}</span>} ·{" "}
                      <Link href={`/session/${encodeURIComponent(t.sessionId)}`} className="project-link">session</Link>
                    </td>
                    <td>{t.kind}</td><td>{t.status}</td>
                    <td>{t.durationMs != null ? fmtDur(t.durationMs) : "-"}</td>
                    <td>{t.startTs?.slice(0, 16).replace("T", " ") ?? "-"}</td>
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
