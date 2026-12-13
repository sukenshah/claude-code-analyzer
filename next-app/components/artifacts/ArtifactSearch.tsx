"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader, Card, Grid, Stack, Badge, EmptyState, Skeleton } from "@/components/ui";
import { useFilters } from "@/hooks/useFilters";
import { useRefreshKey } from "@/hooks/useRefresh";
import { safeHref } from "@/lib/url";
import { fmtCost } from "@/lib/api";
import s from "./ArtifactSearch.module.css";

interface Snippet {
  field: "title" | "content" | "prompt" | "slug" | "project" | "session";
  text: string; ranges: Array<[number, number]>; clipStart: boolean; clipEnd: boolean;
  version?: string; ts?: string; kind?: string; sessionId?: string; promptId?: string;
  file?: string; disk?: { mtime: string; newer: boolean };
}
interface Hit {
  slug: string; title?: string; url?: string; projectKey: string; projectName: string; projectNames: string[];
  sessions: number; primarySessionId: string; versions: number; firstTs: string; lastTs: string; cost: number;
  kinds: string[]; hasContent: boolean; score: number; snippets: Snippet[];
}
interface RailRow { slug: string; title?: string; url?: string; versions: number; cost: number; primarySessionId: string }
interface Result {
  hits: Hit[]; total: number; scopeArtifacts: number; withContent: number;
  mostRevised: RailRow[]; mostExpensive: RailRow[]; truncated?: boolean; error?: string;
}

const PAGE = 50;
const FIELD_CHIPS = [
  { id: "all", label: "All", fields: "" },
  { id: "title", label: "Title", fields: "title" },
  { id: "content", label: "Content", fields: "content" },
  { id: "prompts", label: "Prompts", fields: "prompts" },
] as const;
const KINDS = [
  { id: "", label: "Any kind" },
  { id: "publish", label: "Published page" },
  { id: "edit", label: "Edited" },
  { id: "files", label: "Files" },
  { id: "create", label: "Created from type" },
] as const;
const FIELD_LABEL: Record<Snippet["field"], string> = { title: "title", content: "content", prompt: "prompt", slug: "slug / url", project: "project", session: "session" };

/** Build React nodes from match offsets; the text is never interpreted as HTML. */
function Highlighted({ sn }: { sn: Snippet }) {
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const [a, e] of sn.ranges) {
    if (a < pos) continue;
    if (a > pos) parts.push(sn.text.slice(pos, a));
    parts.push(<mark key={a}>{sn.text.slice(a, e)}</mark>);
    pos = e;
  }
  parts.push(sn.text.slice(pos));
  return <>{sn.clipStart && "…"}{parts}{sn.clipEnd && "…"}</>;
}

const day = (ts: string) => (ts ? ts.slice(0, 10) : "-");

function OpenLinks({ url, sessionId }: { url?: string; sessionId: string }) {
  const href = safeHref(url);
  return (
    <span className={s.links}>
      {href && <a href={href} target="_blank" rel="noopener noreferrer">Open artifact ↗</a>}
      {sessionId && <Link href={`/session/${encodeURIComponent(sessionId)}`}>Open session →</Link>}
    </span>
  );
}

export function ArtifactSearch() {
  const f = useFilters();
  const params = useSearchParams();
  const refreshKey = useRefreshKey();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [regex, setRegex] = useState(false);
  const [chip, setChip] = useState<(typeof FIELD_CHIPS)[number]["id"]>("all");
  const [kind, setKind] = useState("");
  const [hasContent, setHasContent] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setLimit(PAGE); }, [q, regex, chip, kind, hasContent, f.days, f.project]);

  useEffect(() => {
    const ctl = new AbortController();
    const t = setTimeout(() => {
      const p = new URLSearchParams({ q, limit: String(limit) });
      if (f.days !== null) p.set("days", String(f.days));
      if (f.project) p.set("project", f.project);
      if (regex) p.set("regex", "1");
      const fields = FIELD_CHIPS.find((c) => c.id === chip)?.fields;
      if (fields) p.set("fields", fields);
      if (kind) p.set("kind", kind);
      if (hasContent) p.set("hasContent", "1");
      fetch(`/api/artifacts/search?${p}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d) => { if (d.error) setError(d.error); else { setError(null); setData(d); } })
        .catch((e) => { if (e.name !== "AbortError") setError(String(e)); });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, f.project, f.days, regex, chip, kind, hasContent, limit, refreshKey]);

  const searching = q.trim() !== "";
  return (
    <>
      <PageHeader title="Artifacts" subtitle="Search published pages and docs by title, content and the prompts that produced them" />
      <Card className={s.searchCard}>
        <div className={s.searchRow}>
          <label className={s.searchBox}>
            <svg className={s.searchIcon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input className={s.input} placeholder={regex ? "Regex, e.g. weekly|monthly report" : "Search artifacts…"} aria-label="Search artifacts" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          </label>
          <button type="button" className={[s.chip, regex && s.chipOn].filter(Boolean).join(" ")} aria-pressed={regex} onClick={() => setRegex(!regex)}>
            <span className={[s.dot, regex && s.dotOn].filter(Boolean).join(" ")} aria-hidden="true" />Regex
          </button>
        </div>
        <div className={s.searchRow}>
          <div className={s.chips} role="group" aria-label="Search in">
            {FIELD_CHIPS.map((c) => (
              <button key={c.id} type="button" className={[s.chip, chip === c.id && s.chipOn].filter(Boolean).join(" ")} aria-pressed={chip === c.id} onClick={() => setChip(c.id)}>{c.label}</button>
            ))}
          </div>
          <select className={s.select} aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
          <button type="button" className={[s.chip, hasContent && s.chipOn].filter(Boolean).join(" ")} aria-pressed={hasContent} onClick={() => setHasContent(!hasContent)}>
            <span className={[s.dot, hasContent && s.dotOn].filter(Boolean).join(" ")} aria-hidden="true" />Has content
          </button>
          {data && !error && (
            <span className={s.stats}>
              <b>{data.total}</b> {searching ? "match" : "artifact"}{data.total === 1 ? "" : searching ? "es" : "s"} · <b>{data.withContent}</b> of {data.scopeArtifacts} with stored content
            </span>
          )}
        </div>
        {data?.truncated && <p className={s.warn}>Regex scan hit its time budget; results are partial.</p>}
      </Card>
      <Grid>
        <Card span={8} flush title="Results" meta={data ? `${data.hits.length} of ${data.total} · ${searching ? "best match first" : "newest first"}` : undefined}>
          {error ? (
            <EmptyState error title={regex ? "Invalid or unsafe pattern" : "Could not search artifacts"}>{error}</EmptyState>
          ) : !data ? (
            <Skeleton lines={5} />
          ) : data.scopeArtifacts === 0 ? (
            <EmptyState title="No artifacts in this range">Artifacts appear here once Claude publishes a page or doc through the artifacts tools. Try a longer range or all projects.</EmptyState>
          ) : data.total === 0 ? (
            <EmptyState title="No matching artifacts">Try other words, a different field, a longer range, or all projects.</EmptyState>
          ) : (
            <>
              {data.hits.map((h) => (
                <article key={h.slug} className={s.card}>
                  <div className={s.head}>
                    <span className={s.title}>{h.title ?? <span className={s.mono}>{h.slug}</span>}</span>
                    <span className={s.cost}>{fmtCost(h.cost)}</span>
                  </div>
                  <div className={s.meta}>
                    <Badge tone="accent" title={h.projectNames.join(", ")}>{h.projectName}{h.projectNames.length > 1 ? ` +${h.projectNames.length - 1}` : ""}</Badge>
                    {h.kinds.map((k) => <Badge key={k} mono>{k}</Badge>)}
                    <span>{h.versions} version{h.versions === 1 ? "" : "s"}</span>
                    <span>{h.sessions} session{h.sessions === 1 ? "" : "s"}</span>
                    <span>updated {day(h.lastTs)}</span>
                    <OpenLinks url={h.url} sessionId={h.primarySessionId} />
                  </div>
                  {h.snippets.map((sn, i) => (
                    <div key={i} className={s.snippet}>
                      <span className={s.field}>{FIELD_LABEL[sn.field]}{sn.version ? ` · ${sn.version}` : ""}{sn.file ? ` · ${sn.file}` : sn.kind && sn.field === "content" ? ` · ${sn.kind}` : ""}{sn.disk ? (sn.disk.newer ? ` · as on disk ${sn.disk.mtime.slice(0, 10)}` : " · from disk") : ""}</span>
                      <span className={s.snippetText}><Highlighted sn={sn} /></span>
                    </div>
                  ))}
                </article>
              ))}
              <div className={s.more}>
                <span>Showing {data.hits.length} of {data.total}</span>
                {data.hits.length < data.total && <button type="button" onClick={() => setLimit((l) => Math.min(l + PAGE, 200))}>Load more</button>}
              </div>
            </>
          )}
        </Card>
        <Stack span={4}>
          <Rail title="Most revised" subtitle="by versions" rows={data?.mostRevised} value={(r) => `${r.versions} v`} />
          <Rail title="Most expensive" subtitle="cost of producing prompts" rows={data?.mostExpensive} value={(r) => fmtCost(r.cost)} />
          <Card title="Search help">
            <div className={s.help}>
              Words match as prefixes and all must appear. Title matches rank first. Content is the visible text of published pages and edits; for file-based artifacts the file names are indexed, plus the file text when the files still existed on disk at scan time.
              <ul>
                <li><code>weekly report</code> both words</li>
                <li><code>dash.*board</code> with Regex on</li>
              </ul>
            </div>
          </Card>
        </Stack>
      </Grid>
    </>
  );
}

function Rail({ title, subtitle, rows, value }: { title: string; subtitle: string; rows?: RailRow[]; value: (r: RailRow) => string }) {
  return (
    <Card title={title} subtitle={subtitle}>
      {!rows ? <Skeleton lines={3} /> : rows.length === 0 ? (
        <EmptyState compact title="Nothing to rank">No artifacts in this result set.</EmptyState>
      ) : (
        <ol className={s.topList}>
          {rows.map((r) => (
            <li key={r.slug} className={s.topItem}>
              <span className={s.topValue}>{value(r)}</span>
              <span className={s.topText}><Link href={`/artifacts?q=${encodeURIComponent(r.slug)}`}>{r.title ?? r.slug}</Link></span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
