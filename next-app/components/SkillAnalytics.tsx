"use client";

import { useState, useEffect } from "react";

interface SkillRow { skill: string; plugin: string; invocations: number; sessions: number; prompts: number; cost: number; avgCostPerInvocation: number; listedSessions: number }
interface PluginRow { plugin: string; invocations: number; skillsInvoked: number; skillsListed: number; sessions: number; prompts: number; cost: number; avgCostPerInvocation: number; estListingTokens: number }
interface Analytics {
  sessionsInScope: number;
  sessionsWithInvocations: number;
  totalInvocations: number;
  skills: SkillRow[];
  plugins: PluginRow[];
  listing: {
    sessionsWithListing: number; avgListingTokens: number; avgSkillsListed: number; avgTokensPerSkill: number;
    avgListingsPerSession: number; totalListingTokens: number; estCost: number; avgEstCostPerSession: number;
  };
  neverInvoked: Array<{ skill: string; plugin: string; listedSessions: number }>;
}

function fmtCost(n: number): string {
  if (n > 0 && n < 0.005) return "<$0.01";
  return `$${n.toFixed(2)}`;
}
function fmtTok(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n));
}

/** Skill and plugin ROI: invocations, cost of prompts that used them, and the context cost of the skill listing. */
export function SkillAnalytics() {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/skills")
      .then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setData(d)))
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <section className="card">
      <h2>Skill &amp; Plugin ROI</h2>
      <p className="section-desc">
        Skills invoked via the Skill tool or a slash command, with the cost of the prompts that used them (a prompt that
        used several skills counts fully toward each, so skill costs overlap). Every session also carries the skill listing
        in context; compare that overhead with how often each skill is actually used.
      </p>
      {error && <p className="method-note">Could not load: {error}</p>}
      {!error && !data && <p className="method-note">Loading…</p>}
      {data && data.totalInvocations === 0 && data.listing.sessionsWithListing === 0 && (
        <p className="method-note">No skill activity found.</p>
      )}
      {data && (data.totalInvocations > 0 || data.listing.sessionsWithListing > 0) && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-value">{data.totalInvocations}</span>
              <span className="stat-label">Skill invocations</span>
              <span className="stat-sub">{data.sessionsWithInvocations} of {data.sessionsInScope} sessions</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">~{fmtTok(data.listing.avgListingTokens)}</span>
              <span className="stat-label">Skill listing per session (tokens)</span>
              <span className="stat-sub">{data.listing.avgSkillsListed.toFixed(0)} skills, ~{data.listing.avgTokensPerSkill.toFixed(0)} tokens each</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{fmtCost(data.listing.estCost)}</span>
              <span className="stat-label">Est. listing overhead</span>
              <span className="stat-sub">{fmtCost(data.listing.avgEstCostPerSession)}/session · cache-write once + cache-read per later turn</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{data.neverInvoked.length}</span>
              <span className="stat-label">Listed, never invoked</span>
              <span className="stat-sub">skills paying context rent for nothing</span>
            </div>
          </div>

          {data.skills.length > 0 && (
            <>
              <h3>Skills by invocations</h3>
              <table className="table">
                <thead><tr><th>Skill</th><th>Plugin</th><th>Calls</th><th>Sessions</th><th>Prompt cost</th><th>Avg / call</th></tr></thead>
                <tbody>
                  {data.skills.slice(0, 25).map((s) => (
                    <tr key={s.skill}>
                      <td className="mono">{s.skill}</td>
                      <td>{s.plugin}</td>
                      <td>{s.invocations}</td>
                      <td>{s.sessions}</td>
                      <td>{fmtCost(s.cost)}</td>
                      <td>{fmtCost(s.avgCostPerInvocation)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {data.plugins.length > 0 && (
            <>
              <h3>By plugin</h3>
              <table className="table">
                <thead><tr><th>Plugin</th><th>Calls</th><th>Skills used / listed</th><th>Prompt cost</th><th>Est. listing tokens</th></tr></thead>
                <tbody>
                  {data.plugins.map((p) => (
                    <tr key={p.plugin}>
                      <td className="mono">{p.plugin}</td>
                      <td>{p.invocations}</td>
                      <td>{p.skillsInvoked} / {p.skillsListed}</td>
                      <td>{fmtCost(p.cost)}</td>
                      <td>{fmtTok(p.estListingTokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {data.neverInvoked.length > 0 && (
            <>
              <h3>Listed but never invoked</h3>
              <table className="table">
                <thead><tr><th>Skill</th><th>Plugin</th><th>Sessions listed in</th></tr></thead>
                <tbody>
                  {data.neverInvoked.slice(0, 25).map((u) => (
                    <tr key={u.skill}>
                      <td className="mono">{u.skill}</td>
                      <td>{u.plugin}</td>
                      <td>{u.listedSessions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.neverInvoked.length > 25 && <p className="method-note">Showing 25 of {data.neverInvoked.length}.</p>}
            </>
          )}
        </>
      )}
    </section>
  );
}
