"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, fmtCost, fmtTokens } from "@/lib/api";
import type { ActiveSession } from "@/lib/types";

function timeAgo(seconds: number): string {
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

export function ActiveSessions() {
  const [sessions, setSessions] = useState<ActiveSession[]>([]);

  useEffect(() => {
    let mounted = true;
    async function poll() {
      try {
        const data = await api.activeSessions();
        if (mounted) setSessions(data);
      } catch { /* ignore polling errors */ }
    }
    poll();
    const id = setInterval(poll, 5000);
    return () => { mounted = false; clearInterval(id); };
  }, []);

  if (sessions.length === 0) return null;

  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <h2>Live Sessions</h2>
      <div className="active-sessions">
        {sessions.map((s) => {
          const ended = s.state === "ended" || s.state === "stale";
          const isHot = s.state === "busy" || (s.state !== "idle" && !ended && s.secondsAgo < 120);
          return (
            <div key={s.sessionId} className="active-session-row" style={ended ? { opacity: 0.6 } : undefined}>
              <span className={`live-dot ${ended ? "" : isHot ? "live-dot-hot" : "live-dot-warm"}`} style={ended ? { background: "var(--muted)" } : undefined} />
              <div className="active-session-main">
                <Link href={`/session/${encodeURIComponent(s.sessionId)}`} className="link active-session-title">
                  {s.aiTitle ?? s.sessionId.slice(0, 12) + "…"}
                </Link>
                <div className="active-session-meta">
                  <Link href={`/project/${encodeURIComponent(s.projectKey)}`} className="link">
                    {s.projectName}
                  </Link>
                  {s.gitBranch && s.gitBranch !== "HEAD" && (
                    <span className="badge badge-branch">⎇ {s.gitBranch}</span>
                  )}
                  {s.state && s.state !== "active" && (
                    <span className="badge">{s.state === "stale" ? "stale" : ended ? "ended / crashed" : s.state}</span>
                  )}
                  {s.entrypoint && (
                    <span className="badge">{s.entrypoint.replace("claude-", "")}</span>
                  )}
                </div>
              </div>
              <div className="active-session-stats">
                <span className="active-stat">{s.turnCount} turns</span>
                <span className="active-stat">{fmtTokens(s.totals.input_tokens + s.totals.output_tokens)} tokens</span>
                <span className="active-stat-cost">{fmtCost(s.totalCost)}</span>
                <span className="active-time">{timeAgo(s.secondsAgo)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
