"use client";

import { useState } from "react";
import Link from "next/link";
import type { ProjectMemory, MemoryEntry } from "@/lib/types";

const TYPE_COLORS: Record<string, string> = {
  feedback: "var(--orange)",
  project: "var(--purple)",
  user: "var(--green)",
  reference: "var(--accent)",
  mistake: "var(--red)",
};

function TypeBadge({ type }: { type: string | null }) {
  const label = type ?? "untyped";
  const color = TYPE_COLORS[label];
  return <span className="badge" style={color ? { borderColor: color, color } : undefined}>{label}</span>;
}

function age(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (!Number.isFinite(days)) return "—";
  if (days <= 0) return "today";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${(days / 365).toFixed(1)}y ago`;
}

function fmtK(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
}

/** Auto-memory for one project: index files, every memory with type/age/links, and link-health issues. */
export function MemoryExplorer({ memory }: { memory: ProjectMemory }) {
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [showIndex, setShowIndex] = useState(false);

  const q = query.trim().toLowerCase();
  const shown = memory.memories.filter((m) =>
    (!typeFilter || (m.type ?? "untyped") === typeFilter) &&
    (!q || [m.name, m.slug, m.description ?? ""].some((v) => v.toLowerCase().includes(q)))
  );
  const indexTokens = memory.indexes.reduce((a, i) => a + i.estimatedTokens, 0);
  const issueCount = memory.issues.deadLinks.length + memory.issues.orphans.length + memory.issues.brokenIndexEntries.length;
  const bySlug = new Map(memory.memories.map((m) => [m.slug, m]));

  const jump = (slug: string) => {
    setTypeFilter(null);
    setQuery("");
    setOpen(slug);
    requestAnimationFrame(() => document.getElementById(`mem-${slug}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  return (
    <div>
      <p className="section-desc">
        Notes Claude Code saved for this project in <code>~/.claude/projects/…/memory/</code>. The index file is
        loaded into every session; each topic file is read only when it&apos;s needed.
      </p>

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-value">{memory.memories.length}</span>
          <span className="stat-label">Memories</span>
          <span className="stat-sub">~{fmtK(memory.totalTokens)} tokens in total</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">~{fmtK(indexTokens)}</span>
          <span className="stat-label">Index tokens per session</span>
          <span className="stat-sub">{memory.indexes.map((i) => i.relativePath).join(" + ") || "no index file"}</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{issueCount}</span>
          <span className="stat-label">Link issues</span>
          <span className="stat-sub">
            {memory.issues.deadLinks.length} dead · {memory.issues.orphans.length} not indexed · {memory.issues.brokenIndexEntries.length} broken index
          </span>
        </div>
      </div>

      {memory.indexes.length > 1 && (
        <p className="method-note">
          This project has two index files ({memory.indexes.map((i) => i.relativePath).join(" and ")}). The top-level
          one comes from an older layout and may be out of date.
        </p>
      )}

      {issueCount > 0 && (
        <div style={{ margin: "12px 0" }}>
          <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Issues</h3>
          <ul className="method-note" style={{ margin: 0, paddingLeft: 18 }}>
            {memory.issues.brokenIndexEntries.map((b) => (
              <li key={`b-${b.index}-${b.target}`}><code>{b.index}</code> lists <code>{b.target}</code>, which doesn&apos;t exist</li>
            ))}
            {memory.issues.orphans.map((o) => (
              <li key={`o-${o}`}>
                <a href={`#mem-${o}`} onClick={(e) => { e.preventDefault(); jump(o); }}><code>{o}</code></a> isn&apos;t listed in any index, so Claude won&apos;t find it
              </li>
            ))}
            {memory.issues.deadLinks.map((d) => (
              <li key={`d-${d.from}-${d.target}`}>
                <a href={`#mem-${d.from}`} onClick={(e) => { e.preventDefault(); jump(d.from); }}><code>{d.from}</code></a> links to <code>[[{d.target}]]</code>, which doesn&apos;t exist
              </li>
            ))}
          </ul>
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", margin: "12px 0" }}>
        <button className={`btn-sort${typeFilter === null ? " active" : ""}`} onClick={() => setTypeFilter(null)}>
          All ({memory.memories.length})
        </button>
        {Object.entries(memory.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => (
          <button key={t} className={`btn-sort${typeFilter === t ? " active" : ""}`} onClick={() => setTypeFilter(typeFilter === t ? null : t)}>
            {t} ({n})
          </button>
        ))}
        <input
          className="search-input" type="search"
          placeholder="Search name or description…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ marginLeft: "auto", minWidth: 220 }}
        />
        {memory.indexes.length > 0 && (
          <button className="btn-sort" onClick={() => setShowIndex((v) => !v)}>
            {showIndex ? "Hide index" : "Show index"}
          </button>
        )}
      </div>

      {showIndex && memory.indexes.map((i) => (
        <div key={i.relativePath} style={{ marginBottom: 12 }}>
          <div className="method-note"><code>{i.relativePath}</code> · {i.entries.length} entries · ~{fmtK(i.estimatedTokens)} tokens</div>
          <div className="info-page-body" style={{ maxWidth: "none", margin: 0 }} dangerouslySetInnerHTML={{ __html: i.contentHtml }} />
        </div>
      ))}

      <table className="table">
        <thead>
          <tr><th>Memory</th><th>Type</th><th>Updated</th><th>Tokens</th><th>Links</th></tr>
        </thead>
        <tbody>
          {shown.map((m) => (
            <MemoryRow key={m.slug} m={m} open={open === m.slug} onToggle={() => setOpen(open === m.slug ? null : m.slug)} onJump={jump} bySlug={bySlug} />
          ))}
          {shown.length === 0 && (
            <tr><td colSpan={5} className="method-note">No memories match.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function MemoryRow({ m, open, onToggle, onJump, bySlug }: {
  m: MemoryEntry;
  open: boolean;
  onToggle: () => void;
  onJump: (slug: string) => void;
  bySlug: Map<string, MemoryEntry>;
}) {
  const resolveSlug = (t: string) => bySlug.has(t) ? t : [...bySlug.values()].find((x) => x.name === t)?.slug ?? null;
  return (
    <>
      <tr id={`mem-${m.slug}`} onClick={onToggle} style={{ cursor: "pointer" }}>
        <td>
          <div style={{ fontWeight: 600 }}>{open ? "▾" : "▸"} {m.name}</div>
          {m.description && <div className="method-note" style={{ margin: 0 }}>{m.description}</div>}
          {!m.inIndex && <span className="badge badge-limit">not indexed</span>}
        </td>
        <td><TypeBadge type={m.type} /></td>
        <td title={m.modified}>{age(m.modified)}</td>
        <td>{fmtK(m.estimatedTokens)}</td>
        <td>{m.links.length} out · {m.linkedFrom.length} in{m.deadLinks.length > 0 ? ` · ${m.deadLinks.length} dead` : ""}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} style={{ background: "var(--bg2)" }}>
            <div className="method-note" style={{ marginTop: 0 }}>
              <code>{m.fileName}</code>
              {m.originSessionId && (
                <> · created in session{" "}
                  <Link href={`/session/${encodeURIComponent(m.originSessionId)}`} className="project-link">{m.originSessionId.slice(0, 8)}</Link>
                </>
              )}
            </div>
            {(m.links.length > 0 || m.linkedFrom.length > 0) && (
              <div className="session-badges" style={{ marginBottom: 8 }}>
                {m.links.map((t) => {
                  const slug = resolveSlug(t);
                  return slug
                    ? <button key={`o-${t}`} className="badge" onClick={() => onJump(slug)}>→ {t}</button>
                    : <span key={`o-${t}`} className="badge badge-limit">→ {t} (missing)</span>;
                })}
                {m.linkedFrom.map((s) => (
                  <button key={`i-${s}`} className="badge badge-branch" onClick={() => onJump(s)}>← {s}</button>
                ))}
              </div>
            )}
            <div className="info-page-body" style={{ maxWidth: "none", margin: 0 }} dangerouslySetInnerHTML={{ __html: m.bodyHtml }} />
          </td>
        </tr>
      )}
    </>
  );
}
