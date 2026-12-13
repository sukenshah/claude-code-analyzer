"use client";

import { useState, useEffect } from "react";
import { safeHref } from "@/lib/url";
import Link from "next/link";

interface SessionRow { sessionId: string; projectKey: string; projectName: string; versions: number; prompts: number; cost: number }
interface ArtifactRow {
  slug: string; title?: string; url?: string; firstTs: string; lastTs: string; sessions: number; versions: number;
  actions: Record<string, number>; prompts: number; promptsTruncated?: boolean; cost: number; costPerVersion: number; bySession: SessionRow[];
}
interface Analytics {
  sessionsInScope: number; sessionsWithArtifacts: number; totalArtifacts: number; totalVersions: number;
  totalPrompts: number; totalCost: number; anyPromptsTruncated?: boolean; artifacts: ArtifactRow[];
}

function fmtCost(n: number): string {
  if (n > 0 && n < 0.005) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

/** Artifact tracking: published pages/docs, versions, and the cost of the prompts that produced them. */
export function ArtifactAnalytics() {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/artifacts")
      .then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setData(d)))
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <section className="card">
      <h2>Artifacts</h2>
      <p className="section-desc">
        Pages and docs Claude published through artifact tools, with versions and the cost of the prompts that touched
        them (a prompt touching several artifacts counts fully toward each, so per-artifact costs overlap).
      </p>
      {error && <p className="method-note">Could not load: {error}</p>}
      {!error && !data && <p className="method-note">Loading…</p>}
      {data && data.totalArtifacts === 0 && <p className="method-note">No artifact activity found.</p>}
      {data && data.totalArtifacts > 0 && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-value">{data.totalArtifacts}</span>
              <span className="stat-label">Artifacts</span>
              <span className="stat-sub">{data.sessionsWithArtifacts} of {data.sessionsInScope} sessions</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{data.totalVersions}</span>
              <span className="stat-label">Versions published</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{fmtCost(data.totalCost)}</span>
              <span className="stat-label">Producing-prompt cost</span>
              <span className="stat-sub">{data.totalPrompts} prompts, de-duplicated</span>
            </div>
          </div>
          <table className="table">
            <thead><tr><th>Artifact</th><th>Sessions</th><th>Versions</th><th>Actions</th><th>Prompt cost</th><th>Per version</th></tr></thead>
            <tbody>
              {data.artifacts.slice(0, 25).map((a) => (
                <tr key={a.slug}>
                  <td>
                    {safeHref(a.url) ? <a href={safeHref(a.url)} target="_blank" rel="noreferrer">{a.title ?? a.slug}</a> : (a.title ?? <span className="mono">{a.slug}</span>)}
                    {a.bySession[0] && (
                      <> · <Link href={`/session/${encodeURIComponent(a.bySession[0].sessionId)}`} className="project-link">session</Link></>
                    )}
                  </td>
                  <td>{a.sessions}</td>
                  <td>{a.versions}</td>
                  <td className="mono">{Object.entries(a.actions).map(([k, v]) => `${k}:${v}`).join(" ")}</td>
                  <td>{fmtCost(a.cost)}{a.promptsTruncated && <span title="Prompt list hit the cap: cost may be understated"> *</span>}</td>
                  <td>{a.versions ? fmtCost(a.costPerVersion) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.anyPromptsTruncated && <p className="method-note">* Prompt list hit the per-artifact cap; cost may be understated.</p>}
          {data.artifacts.length > 25 && <p className="method-note">Showing 25 of {data.artifacts.length}.</p>}
        </>
      )}
    </section>
  );
}
