"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import type { ProjectMemory, MemoryEntry } from "@/lib/types";
import { Badge, KpiRow, KpiCard, type BadgeTone } from "@/components/ui";
import prose from "./plans/Prose.module.css";
import s from "./MemoryExplorer.module.css";

const TYPE_TONES: Record<string, BadgeTone> = {
  feedback: "warn",
  project: "accent",
  user: "good",
  reference: "accent",
  mistake: "bad",
};

function TypeBadge({ type }: { type: string | null }) {
  const label = type ?? "untyped";
  return <Badge tone={TYPE_TONES[label] ?? "neutral"}>{label}</Badge>;
}

function age(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (!Number.isFinite(days)) return "-";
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
      <p className={s.desc}>
        Notes Claude Code saved for this project in <code>~/.claude/projects/…/memory/</code>. The index file is
        loaded into every session; each topic file is read only when it&apos;s needed.
      </p>

      <KpiRow aria-label="Memory summary">
        <KpiCard label="Memories" value={String(memory.memories.length)} sub={`~${fmtK(memory.totalTokens)} tokens in total`} />
        <KpiCard label="Index tokens per session" value={`~${fmtK(indexTokens)}`} sub={memory.indexes.map((i) => i.relativePath).join(" + ") || "no index file"} />
        <KpiCard
          label="Link issues" value={String(issueCount)} tone={issueCount > 0 ? "warn" : "neutral"}
          sub={`${memory.issues.deadLinks.length} dead · ${memory.issues.orphans.length} not indexed · ${memory.issues.brokenIndexEntries.length} broken index`}
        />
      </KpiRow>

      {memory.indexes.length > 1 && (
        <p className={s.note}>
          This project has two index files ({memory.indexes.map((i) => i.relativePath).join(" and ")}). The top-level
          one comes from an older layout and may be out of date.
        </p>
      )}

      {issueCount > 0 && (
        <div>
          <h3 className={s.issuesTitle}>Issues</h3>
          <ul className={s.issues}>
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

      <div className={s.toolbar}>
        <button type="button" className={`${s.chip} ${typeFilter === null ? s.chipOn : ""}`} onClick={() => setTypeFilter(null)}>
          All ({memory.memories.length})
        </button>
        {Object.entries(memory.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => (
          <button key={t} type="button" className={`${s.chip} ${typeFilter === t ? s.chipOn : ""}`} onClick={() => setTypeFilter(typeFilter === t ? null : t)}>
            {t} ({n})
          </button>
        ))}
        <input className={s.search} type="search" placeholder="Search name or description…" aria-label="Search memories" value={query} onChange={(e) => setQuery(e.target.value)} />
        {memory.indexes.length > 0 && (
          <button type="button" className={s.chip} onClick={() => setShowIndex((v) => !v)}>{showIndex ? "Hide index" : "Show index"}</button>
        )}
      </div>

      {showIndex && memory.indexes.map((i) => (
        <div key={i.relativePath} className={s.indexBlock}>
          <div className={s.note}><code>{i.relativePath}</code> · {i.entries.length} entries · ~{fmtK(i.estimatedTokens)} tokens</div>
          <div className={prose.prose} dangerouslySetInnerHTML={{ __html: i.contentHtml }} />
        </div>
      ))}

      <div className={s.scroll}>
        <table className={s.table}>
          <thead>
            <tr><th scope="col">Memory</th><th scope="col">Type</th><th scope="col">Updated</th><th scope="col" className={s.num}>Tokens</th><th scope="col">Links</th></tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <MemoryRow key={m.slug} m={m} open={open === m.slug} onToggle={() => setOpen(open === m.slug ? null : m.slug)} onJump={jump} bySlug={bySlug} />
            ))}
            {shown.length === 0 && <tr><td colSpan={5} className={s.empty}>No memories match.</td></tr>}
          </tbody>
        </table>
      </div>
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
    <Fragment>
      <tr id={`mem-${m.slug}`} className={s.row} onClick={onToggle}>
        <td>
          <button type="button" className={s.name} aria-expanded={open}>{open ? "▾" : "▸"} {m.name}</button>
          {m.description && <div className={s.descr}>{m.description}</div>}
          {!m.inIndex && <Badge tone="bad">not indexed</Badge>}
        </td>
        <td><TypeBadge type={m.type} /></td>
        <td title={m.modified}>{age(m.modified)}</td>
        <td className={s.num}>{fmtK(m.estimatedTokens)}</td>
        <td>{m.links.length} out · {m.linkedFrom.length} in{m.deadLinks.length > 0 ? ` · ${m.deadLinks.length} dead` : ""}</td>
      </tr>
      {open && (
        <tr className={s.detail}>
          <td colSpan={5}>
            <div className={s.detailMeta}>
              <code>{m.fileName}</code>
              {m.originSessionId && (
                <> · created in session{" "}
                  <Link href={`/session/${encodeURIComponent(m.originSessionId)}`}>{m.originSessionId.slice(0, 8)}</Link>
                </>
              )}
            </div>
            {(m.links.length > 0 || m.linkedFrom.length > 0) && (
              <div className={s.links}>
                {m.links.map((t) => {
                  const slug = resolveSlug(t);
                  return slug
                    ? <button key={`o-${t}`} type="button" className={s.linkBtn} onClick={() => onJump(slug)}>→ {t}</button>
                    : <Badge key={`o-${t}`} tone="bad">→ {t} (missing)</Badge>;
                })}
                {m.linkedFrom.map((src) => (
                  <button key={`i-${src}`} type="button" className={s.linkBtn} onClick={() => onJump(src)}>← {src}</button>
                ))}
              </div>
            )}
            <div className={prose.prose} dangerouslySetInnerHTML={{ __html: m.bodyHtml }} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}
