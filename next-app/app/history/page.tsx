"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PageHeader, Card, Grid, Stack, Badge, EmptyState, Skeleton, type BadgeTone } from "@/components/ui";
import { useFilters } from "@/hooks/useFilters";
import { useRefreshKey } from "@/hooks/useRefresh";
import { formatPromptText, isReformatted } from "@/lib/formatPromptText";
import s from "@/components/history/HistoryView.module.css";

interface Hit {
  ts: number; project: string; projectKey: string; projectName: string; text: string;
  sessionId?: string; promptId?: string; promptCost?: number; origin?: string; matchRanges: Array<[number, number]>;
}
interface Result { hits: Hit[]; total: number; truncated?: boolean; error?: string }

const CLIP = 600;
const PAGE = 100;

function fmtCost(n: number): string {
  if (n > 0 && n < 0.005) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

/** Origin of the linked prompt (from the session timeline); unlinked hits fall back to the one reliable text marker. */
function originOf(h: Hit): { label: string; tone: BadgeTone } {
  const o = h.origin ?? (/^\s*<task-notification/.test(h.text) ? "task_notification" : "human");
  if (o === "human") return { label: "human", tone: "neutral" };
  if (o === "scheduled") return { label: o, tone: "warn" };
  return { label: o, tone: "accent" };
}

function Highlighted({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const [a, e] of ranges) {
    if (a < pos) continue;
    if (a > pos) parts.push(text.slice(pos, a));
    parts.push(<mark key={a}>{text.slice(a, e)}</mark>);
    pos = e;
  }
  parts.push(text.slice(pos));
  return <>{parts}</>;
}

const dayKey = (ts: number) => new Date(ts).toLocaleDateString("en-CA");
function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const yest = new Date(Date.now() - 86_400_000);
  const base = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  if (d.toDateString() === today.toDateString()) return `Today · ${base}`;
  if (d.toDateString() === yest.toDateString()) return `Yesterday · ${base}`;
  return base;
}

export default function HistoryPage() {
  const f = useFilters();
  const refreshKey = useRefreshKey();
  const [q, setQ] = useState("");
  const [regex, setRegex] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setLimit(PAGE); }, [q, regex, f.days, f.project]);

  useEffect(() => {
    const ctl = new AbortController();
    const t = setTimeout(() => {
      const params = new URLSearchParams({ q, days: String(f.days ?? 0), limit: String(limit) });
      if (f.project) params.set("project", f.project);
      if (regex) params.set("regex", "1");
      fetch(`/api/history?${params}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d) => { if (d.error) { setError(d.error); } else { setError(null); setData(d); } })
        .catch((e) => { if (e.name !== "AbortError") setError(String(e)); });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, f.project, f.days, regex, limit, refreshKey]);

  const groups = useMemo(() => {
    const m = new Map<string, { ts: number; hits: Hit[] }>();
    for (const h of data?.hits ?? []) {
      const k = dayKey(h.ts);
      const g = m.get(k) ?? { ts: h.ts, hits: [] };
      g.hits.push(h);
      m.set(k, g);
    }
    return [...m.values()];
  }, [data]);

  const top = useMemo(
    () => [...(data?.hits ?? [])].filter((h) => h.promptCost !== undefined).sort((a, b) => (b.promptCost ?? 0) - (a.promptCost ?? 0)).slice(0, 5),
    [data],
  );
  const linked = data && data.hits.length ? Math.round((data.hits.filter((h) => h.sessionId).length / data.hits.length) * 100) : 0;
  const costed = data && data.hits.length ? Math.round((data.hits.filter((h) => h.promptCost !== undefined).length / data.hits.length) * 100) : 0;

  return (
    <>
      <PageHeader title="Prompt history" subtitle="Everything typed to Claude Code, linked to sessions and cost" />
      <Card className={s.searchCard}>
        <div className={s.searchRow}>
          <label className={s.searchBox}>
            <svg className={s.searchIcon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input className={s.input} placeholder={regex ? "Regex, e.g. ^Scheduled|fix(es|ed)?" : "Search everything you typed…"} aria-label="Search prompts" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          </label>
          <button type="button" className={[s.chip, regex && s.chipOn].filter(Boolean).join(" ")} aria-pressed={regex} onClick={() => setRegex(!regex)}>
            <span className={[s.dot, regex && s.dotOn].filter(Boolean).join(" ")} aria-hidden="true" />Regex
          </button>
        </div>
        <div className={s.searchRow}>
          {data && !error && (
            <span className={s.stats}>
              <b>{data.total}</b> match{data.total === 1 ? "" : "es"} · <b>{linked}%</b> linked to a session · <b>{costed}%</b> with cost
            </span>
          )}
        </div>
        {data?.truncated && <p className={s.warn}>Regex scan hit its time budget; results are partial.</p>}
      </Card>
      <Grid>
        <Card span={8} flush title="Results" meta={data ? `${data.hits.length} of ${data.total} · newest first` : undefined}>
          {error ? (
            <EmptyState error title={regex ? "Invalid or unsafe pattern" : "Could not load history"}>{error}</EmptyState>
          ) : !data ? (
            <Skeleton lines={5} />
          ) : data.total === 0 ? (
            <EmptyState title="No matching prompts">Try a broader search, a longer range, or all projects.</EmptyState>
          ) : (
            <>
              {groups.map((g) => (
                <div key={dayKey(g.ts)}>
                  <div className={s.dayHead}><span>{dayLabel(g.ts)}</span><span>{g.hits.length} prompt{g.hits.length === 1 ? "" : "s"}</span></div>
                  {g.hits.map((h, i) => {
                    const o = originOf(h);
                    return (
                      <div key={`${h.ts}-${i}`} className={s.row}>
                        <span className={s.time}>{new Date(h.ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
                        <span className={s.proj} title={h.project}>{h.projectName}</span>
                        <span className={s.text}>
                          {isReformatted(h.text) ? formatPromptText(h.text) : (
                            <>
                              <Highlighted text={h.text.length > CLIP ? h.text.slice(0, CLIP) : h.text} ranges={h.matchRanges.filter(([, e]) => e <= CLIP)} />
                              {h.text.length > CLIP && "…"}
                            </>
                          )}
                        </span>
                        <span><Badge tone={o.tone} mono={o.label !== "human"}>{o.label}</Badge></span>
                        {h.promptCost !== undefined ? <span className={s.cost}>{fmtCost(h.promptCost)}</span> : <span className={s.noCost}>-</span>}
                        <span className={s.open}>{h.sessionId ? <Link href={`/session/${encodeURIComponent(h.sessionId)}`}>Open session →</Link> : <span className={s.noCost}>-</span>}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div className={s.more}>
                <span>Showing {data.hits.length} of {data.total}</span>
                {data.hits.length < data.total && <button type="button" onClick={() => setLimit((l) => Math.min(l + PAGE, 500))}>Load more</button>}
              </div>
            </>
          )}
        </Card>
        <Stack span={4}>
          <Card title="Most expensive prompts" subtitle="in this result set">
            {top.length === 0 ? (
              <EmptyState compact title="No costed prompts">Hits without a linked prompt have no cost.</EmptyState>
            ) : (
              <ol className={s.topList}>
                {top.map((h, i) => (
                  <li key={`${h.ts}-${i}`} className={s.topItem}>
                    <span className={s.topCost}>{fmtCost(h.promptCost ?? 0)}</span>
                    <span className={s.topText}>{h.sessionId ? <Link href={`/session/${encodeURIComponent(h.sessionId)}`}>{formatPromptText(h.text)}</Link> : formatPromptText(h.text)}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card title="Regex help">
            <div className={s.help}>
              Turn on Regex for patterns in JavaScript syntax, case-insensitive. Very slow patterns are stopped at a time budget.
              <ul>
                <li><code>^Scheduled</code> prompts starting with a word</li>
                <li><code>fix(es|ed)?</code> alternatives</li>
                <li><code>TODO|FIXME</code> either term</li>
              </ul>
            </div>
          </Card>
        </Stack>
      </Grid>
    </>
  );
}
