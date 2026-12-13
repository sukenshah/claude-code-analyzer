"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

interface Hit {
  ts: number; project: string; projectKey: string; projectName: string; text: string;
  sessionId?: string; promptId?: string; promptCost?: number; matchRanges: Array<[number, number]>;
}
interface Result { hits: Hit[]; total: number; error?: string }

function fmtCost(n: number): string {
  if (n > 0 && n < 0.005) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

function Highlighted({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const [s, e] of ranges) {
    if (s < pos) continue;
    if (s > pos) parts.push(text.slice(pos, s));
    parts.push(<mark key={s}>{text.slice(s, e)}</mark>);
    pos = e;
  }
  parts.push(text.slice(pos));
  return <>{parts}</>;
}

export default function HistoryPage() {
  const [q, setQ] = useState("");
  const [project, setProject] = useState("");
  const [days, setDays] = useState(0);
  const [regex, setRegex] = useState(false);
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    const t = setTimeout(() => {
      const params = new URLSearchParams({ q, days: String(days) });
      if (project) params.set("project", project);
      if (regex) params.set("regex", "1");
      fetch(`/api/history?${params}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d) => { if (d.error) { setError(d.error); } else { setError(null); setData(d); } })
        .catch((e) => { if (e.name !== "AbortError") setError(String(e)); });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, project, days, regex]);

  return (
    <section className="card">
      <h2>Prompt history{data && <span className="search-count">{data.total} match{data.total === 1 ? "" : "es"}</span>}</h2>
      <p className="section-desc">Everything you typed to Claude Code, across all projects. Hits link to their session and, when matched, the cost of that prompt.</p>
      <input className="search-input" placeholder="Search prompts…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
        <input className="search-input" style={{ width: 220, marginBottom: 0 }} placeholder="Project filter" value={project} onChange={(e) => setProject(e.target.value)} />
        <select className="search-input" style={{ width: 150, marginBottom: 0 }} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={0}>All time</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
        </select>
        <label style={{ fontSize: 13 }}><input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /> Regex</label>
      </div>
      {error && <p className="method-note">{error}</p>}
      {!error && !data && <p className="method-note">Loading…</p>}
      {!error && data && data.total === 0 && <p className="method-note">No matching prompts.</p>}
      {!error && data && data.total > 0 && (
        <table className="table">
          <thead><tr><th>When</th><th>Project</th><th>Prompt</th><th>Cost</th><th>Session</th></tr></thead>
          <tbody>
            {data.hits.map((h, i) => (
              <tr key={`${h.ts}-${i}`}>
                <td className="mono" style={{ whiteSpace: "nowrap" }}>{new Date(h.ts).toLocaleString()}</td>
                <td>{h.projectName}</td>
                <td style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", maxWidth: 560 }}>
                  <Highlighted text={h.text.length > 600 ? h.text.slice(0, 600) : h.text} ranges={h.matchRanges.filter(([, e]) => e <= 600)} />
                  {h.text.length > 600 && "…"}
                </td>
                <td>{h.promptCost !== undefined ? fmtCost(h.promptCost) : "-"}</td>
                <td>{h.sessionId ? <Link href={`/session/${encodeURIComponent(h.sessionId)}`} className="project-link">session</Link> : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
