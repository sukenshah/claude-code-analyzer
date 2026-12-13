"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Recommendation, ContextTax, CostReconciliation, SessionReconciliation, SkillAnalytics, EfficiencyInsights, CodeChurn, CompactionQuality } from "@claude-analyzer/analyzer";
import type { ActiveSession, GlobalSummary, SessionSummary } from "@/lib/types";
import { fmtCost } from "@/lib/api";
import { useFilters, withFilters } from "@/hooks/useFilters";
import { useApi, useRefreshKey } from "@/hooks/useRefresh";
import { useAllSessions, promptCount } from "@/hooks/useSessions";
import { usePlan } from "@/hooks/usePlan";
import {
  PageHeader, KpiRow, KpiCard, Card, CardDivider, Grid, Stack, Heatmap, ShareBar, modelColor, TrendSpark,
  DataTable, Badge, EmptyState, Skeleton, type Column, type Tone,
} from "@/components/ui";
import { LongTermHistory } from "./LongTermHistory";
import s from "./Overview.module.css";

type Efficiency = EfficiencyInsights & { codeChurn: CodeChurn };
interface CompactionResponse { quality: CompactionQuality }

const DAY = 86_400_000;

function fmtBig(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}
const fmtUsd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtPct = (n: number, digits = 1) => `${n.toFixed(digits)}%`;
const signed = (n: number, digits = 1) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`;
const shortDate = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Polls /api/active-sessions every 5s (same cadence as the old Live Sessions card). */
function useActiveSessions(): ActiveSession[] | null {
  const refreshKey = useRefreshKey();
  const [list, setList] = useState<ActiveSession[] | null>(null);
  useEffect(() => {
    let alive = true;
    const poll = () => fetch("/api/active-sessions").then((r) => (r.ok ? r.json() : [])).then((d) => { if (alive) setList(d); }).catch(() => {});
    poll();
    const t = setInterval(poll, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [refreshKey]);
  return list;
}

/** Reconciliation restricted to the sessions in scope (same math as buildCostReconciliation). */
function scopedDrift(recon: CostReconciliation | null, ids: Set<string> | null) {
  if (!recon) return null;
  const rows = ids ? recon.sessions.filter((r) => ids.has(r.sessionId)) : recon.sessions;
  const computed = rows.reduce((a, r) => a + r.computedCost, 0);
  const reported = rows.reduce((a, r) => a + r.reportedCost, 0);
  const delta = computed - reported;
  const pct = reported > 0 ? (delta / reported) * 100 : 0;
  const top = [...rows].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
  return { rows, computed, reported, delta, pct, top, threshold: recon.driftThresholdPct };
}

interface Finding { tone: "bad" | "warn" | "neutral"; title: string; body: string; href: string; saving?: number }

function buildFindings(args: {
  drift: ReturnType<typeof scopedDrift>;
  sessions: SessionSummary[];
  skills: SkillAnalytics | null;
  tax: ContextTax | null;
  eff: Efficiency | null;
  compaction: CompactionQuality | null;
  recs: Recommendation[] | null;
}): Finding[] {
  const out: Finding[] = [];
  const { drift, sessions, skills, tax, eff, compaction } = args;
  if (drift && drift.reported > 0 && Math.abs(drift.pct) > drift.threshold) {
    const one = drift.top && Math.abs(drift.top.delta) > 0.6 * Math.abs(drift.delta);
    out.push({
      tone: "warn",
      title: `Cost drift above ${drift.threshold}%`,
      body: `${fmtCost(Math.abs(drift.delta))} ${drift.delta > 0 ? "more" : "less"} than Claude Code reports (${signed(drift.pct)})${one ? ", mostly one session" : ""}`,
      href: "/spend?tab=reconciliation",
    });
  }
  const hits = sessions.reduce((a, x) => a + (x.meta.limitHitCount ?? 0), 0);
  if (hits > 0) {
    const withHits = sessions.filter((x) => (x.meta.limitHitCount ?? 0) > 0).length;
    out.push({ tone: "bad", title: `${hits} context-limit hit${hits === 1 ? "" : "s"}`, body: `In ${withHits} of ${sessions.length} sessions`, href: "/context?tab=limits" });
  }
  if (compaction && compaction.midWork.count > 0 && compaction.idle.count > 0 && compaction.midWork.avgPostCost > compaction.idle.avgPostCost * 1.2) {
    out.push({
      tone: "neutral",
      title: "Mid-work compactions cost more",
      body: `${fmtCost(compaction.midWork.avgPostCost)} to recover vs ${fmtCost(compaction.idle.avgPostCost)} when idle`,
      href: "/context?tab=compaction",
    });
  }
  if (skills && skills.neverInvoked.length > 0) {
    out.push({
      tone: "neutral",
      title: `${skills.neverInvoked.length} skills listed, never used`,
      body: `≈${fmtBig(skills.listing.avgListingTokens)} tokens of skill list in every session`,
      href: "/spend?tab=skills",
    });
  }
  if (tax && tax.share > 0.1) {
    out.push({
      tone: "warn",
      title: `Context tax is ${(tax.share * 100).toFixed(0)}% of spend`,
      body: `${fmtCost(tax.totalCost)} on injected context${tax.topSource ? `, mostly ${tax.topSource.name}` : ""} · ≈${fmtBig(tax.tokensPerPrompt)} tokens per prompt`,
      href: "/context?tab=tax",
    });
  }
  if (eff && eff.codeChurn.thrashFiles > 0) {
    out.push({
      tone: "neutral",
      title: `${eff.codeChurn.thrashFiles} thrash file${eff.codeChurn.thrashFiles === 1 ? "" : "s"}`,
      body: `Edited repeatedly across prompts · ${fmtCost(eff.codeChurn.thrashCost)} of prompts`,
      href: "/quality?tab=churn",
    });
  }
  if (eff && eff.cacheMiss.estWastedCost >= 1) {
    out.push({ tone: "neutral", title: `${fmtCost(eff.cacheMiss.estWastedCost)} lost to cache misses`, body: `${eff.cacheMiss.turnsAffected} turns re-wrote cached context`, href: "/spend?tab=cache" });
  }
  const rank = { bad: 0, warn: 1, neutral: 2 };
  const top = (args.recs ?? []).slice(0, 2).map((r): Finding => ({ tone: "neutral", title: r.title, body: r.summary, href: r.href, saving: r.estMonthlySavings }));
  const sorted = out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  // Bad findings lead, then up to two recommendations, then the rest.
  const bad = sorted.filter((f) => f.tone === "bad");
  return [...bad, ...top, ...sorted.filter((f) => f.tone !== "bad")].slice(0, 5);
}

export function Overview() {
  const f = useFilters();
  const { plan } = usePlan();
  const summary = useApi<GlobalSummary>("/api/summary");
  const eff = useApi<Efficiency>(withFilters("/api/efficiency", f.query));
  const recon = useApi<CostReconciliation>("/api/reconciliation");
  const skills = useApi<SkillAnalytics>(withFilters("/api/skills", f.query));
  const tax = useApi<ContextTax>(withFilters("/api/context-tax", f.query));
  const compaction = useApi<CompactionResponse>("/api/compaction");
  const recs = useApi<Recommendation[]>(withFilters("/api/recommendations", f.query));
  const live = useActiveSessions();
  const { sessions, error: sessionsError } = useAllSessions({ days: f.days, project: f.project });

  const scoped = f.days !== null || f.project !== null;
  const ids = useMemo(() => (sessions && scoped ? new Set(sessions.map((x) => x.sessionId)) : null), [sessions, scoped]);
  const drift = useMemo(() => scopedDrift(recon.data, ids), [recon.data, ids]);
  const reconBySession = useMemo(() => new Map<string, SessionReconciliation>((recon.data?.sessions ?? []).map((r) => [r.sessionId, r])), [recon.data]);
  const liveBySession = useMemo(() => new Map((live ?? []).map((x) => [x.sessionId, x])), [live]);

  const kpis = useMemo(() => {
    if (!sessions) return null;
    const spend = sessions.reduce((a, x) => a + x.totalCost, 0);
    const t = sessions.reduce((a, x) => ({
      read: a.read + x.totals.cache_read_input_tokens,
      input: a.input + x.totals.input_tokens + x.totals.cache_read_input_tokens + x.totals.cache_creation_input_tokens,
    }), { read: 0, input: 0 });
    const compactions = sessions.flatMap((x) => x.meta.compactEvents ?? []);
    return {
      spend,
      subagents: sessions.reduce((a, x) => a + x.subagentCount, 0),
      prompts: sessions.reduce((a, x) => a + promptCount(x), 0),
      projects: new Set(sessions.map((x) => x.projectKey)).size,
      cacheRead: t.read,
      inputSide: t.input,
      cachePct: t.input > 0 ? (t.read / t.input) * 100 : 0,
      hits: sessions.reduce((a, x) => a + (x.meta.limitHitCount ?? 0), 0),
      compactions: compactions.length,
      idle: compactions.filter((c) => c.idle).length,
    };
  }, [sessions]);

  const trend = useMemo(() => {
    const daily = summary.data?.dailyStats;
    if (!daily || daily.length === 0) return null;
    const n = f.days === 7 ? 7 : 30;
    const byDate = new Map(daily.map((d) => [d.date, d.cost]));
    const end = Date.now();
    const days = Array.from({ length: n }, (_, i) => new Date(end - (n - 1 - i) * DAY).toISOString().slice(0, 10));
    const values = days.map((d) => byDate.get(d) ?? 0);
    const avg = values.reduce((a, v) => a + v, 0) / n;
    return { n, days, values, avg };
  }, [summary.data, f.days]);

  const findings = useMemo(
    () => (sessions ? buildFindings({ drift, sessions, skills: skills.data, tax: tax.data, eff: eff.data, compaction: compaction.data?.quality ?? null, recs: recs.data }) : null),
    [drift, sessions, skills.data, tax.data, eff.data, compaction.data, recs.data],
  );

  const rangeLabel = f.days ? `Last ${f.days} days` : summary.data?.dailyStats.length
    ? `${shortDate(summary.data.dailyStats[0]!.date)} – ${shortDate(summary.data.dailyStats[summary.data.dailyStats.length - 1]!.date)}`
    : "All time";
  const subtitle = kpis
    ? `${rangeLabel} · ${kpis.projects} project${kpis.projects === 1 ? "" : "s"} · ${sessions!.length} session${sessions!.length === 1 ? "" : "s"} · ${kpis.prompts.toLocaleString()} prompts`
    : rangeLabel;

  const driftTone: Tone = drift && Math.abs(drift.pct) > drift.threshold ? "warn" : "neutral";
  const alive = (live ?? []).filter((x) => x.state !== "ended" && x.state !== "stale");

  const models = summary.data
    ? Object.entries(summary.data.byModel).filter(([m]) => m !== "<synthetic>").sort((a, b) => b[1].cost - a[1].cost)
    : [];

  const columns: Column<SessionSummary>[] = [
    { key: "title", header: "Session", truncate: true, render: (x) => <Link href={`/session/${encodeURIComponent(x.sessionId)}`}>{x.meta.aiTitle ?? `${x.sessionId.slice(0, 8)}…`}</Link> },
    { key: "project", header: "Project", render: (x) => x.projectName },
    { key: "cost", header: "Cost", numeric: true, strong: true, render: (x) => fmtUsd(x.totalCost) },
    { key: "prompts", header: "Prompts", numeric: true, render: (x) => promptCount(x).toLocaleString() },
    { key: "subagents", header: "Subagents", numeric: true, render: (x) => x.subagentCount.toLocaleString() },
    {
      key: "status", header: "Status", render: (x) => {
        const l = liveBySession.get(x.sessionId);
        if (l?.state === "busy") return <Badge tone="good" dot>Live · busy</Badge>;
        const r = reconBySession.get(x.sessionId);
        if (r && recon.data && Math.abs(r.deltaPct) > recon.data.driftThresholdPct) return <Badge tone="warn">{signed(r.deltaPct)} drift</Badge>;
        if (l && (l.state === "idle" || l.state === "active")) return <Badge>Idle</Badge>;
        return <span className={s.small}>Ended</span>;
      },
    },
  ];

  if (sessionsError) {
    return (
      <>
        <PageHeader title="Overview" />
        <Card><EmptyState error title="Could not load sessions">{sessionsError}</EmptyState></Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Overview" subtitle={subtitle} />
      {plan.isSubscription && (
        <p className={s.notice}><strong>{plan.label}</strong>: costs are API-equivalent estimates; your actual spend is the flat ${plan.monthlyCost}/mo subscription.</p>
      )}

      <KpiRow>
        <KpiCard
          label={plan.isSubscription ? "API-equivalent spend" : "Total spend"}
          value={kpis ? fmtUsd(kpis.spend) : <Skeleton width={140} height={30} />}
          href="/spend?tab=overview"
          sub={drift && drift.reported > 0
            ? <>Reported {fmtUsd(drift.reported)} · <span className={driftTone === "warn" ? s.toneWarn : undefined}>{signed(drift.pct)} drift</span></>
            : recon.loading ? <Skeleton width={160} /> : "No Claude Code cost reports to compare"}
        />
        <KpiCard
          label="Subagent share"
          value={eff.data ? fmtPct(eff.data.subagentShare.subagentCostPct) : <Skeleton width={100} height={30} />}
          href="/agents"
          sub={eff.data && kpis ? `${fmtUsd(eff.data.subagentShare.subagentCost)} across ${kpis.subagents.toLocaleString()} subagents` : <Skeleton width={160} />}
        />
        <KpiCard
          label="Cache reads"
          value={kpis ? fmtPct(kpis.cachePct, 0) : <Skeleton width={80} height={30} />}
          tone={kpis && kpis.inputSide > 0 && kpis.cachePct < 50 ? "warn" : "neutral"}
          href="/spend?tab=cache"
          sub={kpis ? `${fmtBig(kpis.cacheRead)} of ${fmtBig(kpis.inputSide)} input tokens` : <Skeleton width={160} />}
        />
        <KpiCard
          label="Context pressure"
          value={kpis ? `${kpis.hits} hit${kpis.hits === 1 ? "" : "s"}` : <Skeleton width={90} height={30} />}
          tone={kpis && kpis.hits > 0 ? "bad" : kpis ? "ok" : "neutral"}
          href="/context?tab=limits"
          sub={kpis ? `${kpis.compactions} compactions · ${kpis.idle} idle` : <Skeleton width={160} />}
        />
      </KpiRow>

      <Grid>
        <Card span={8} title="Spend by hour × weekday" meta={<span>stronger colour = more $ · UTC</span>}>
          {eff.data?.hourWeekday ? (
            eff.data.hourWeekday.flat().some((c) => c.cost > 0) ? (
              <Heatmap
                label="Spend by weekday and hour (UTC)"
                values={eff.data.hourWeekday.map((row) => row.map((c) => c.cost))}
                format={fmtCost}
                describe={(d, h) => {
                  const c = eff.data!.hourWeekday[d]![h]!;
                  return `${c.turns.toLocaleString()} turns · ${c.prompts.toLocaleString()} prompts`;
                }}
              />
            ) : <EmptyState compact title="No activity in this range" />
          ) : eff.error ? <EmptyState compact error title="Could not load activity">{eff.error}</EmptyState> : <Skeleton height={170} />}
          <CardDivider />
          <div className={s.split}>
            <div>
              <div className={s.subhead}><h3>By model</h3><span className={s.small}>{summary.data ? `of ${fmtUsd(summary.data.totalCost)}${scoped ? " · all time" : ""}` : ""}</span></div>
              {summary.data
                ? models.length
                  ? <ShareBar aria-label="Spend by model" format={fmtUsd} total={summary.data.totalCost} rows={models.map(([m, v]) => ({ key: m, label: m.replace(/^claude-/, ""), value: v.cost, color: modelColor(m) }))} />
                  : <EmptyState compact title="No model usage yet" />
                : <Skeleton lines={4} />}
            </div>
            <div>
              <div className={s.subhead}><h3>{trend ? `${trend.n}-day trend` : "Trend"}</h3><span className={s.small}>{f.project ? "all projects" : "daily spend"}</span></div>
              {trend
                ? <TrendSpark label={`Daily spend, last ${trend.n} days`} values={trend.values} captions={[shortDate(trend.days[0]!), `~${fmtCost(trend.avg)}/day avg`, shortDate(trend.days[trend.days.length - 1]!)]} />
                : summary.loading ? <Skeleton height={64} /> : <EmptyState compact title="No daily data" />}
            </div>
          </div>
        </Card>

        <Stack span={4}>
          <Card title="Live now" meta={live ? `${alive.length} session${alive.length === 1 ? "" : "s"} alive` : undefined}>
            {!live ? <Skeleton lines={3} /> : alive.length === 0 ? <EmptyState compact title="No sessions running">Start Claude Code and it shows up here within seconds.</EmptyState> : (
              <ul className={s.live}>
                {alive.slice(0, 5).map((x) => (
                  <li key={x.sessionId} className={s.liveRow}>
                    <span className={`${s.dot} ${x.state === "busy" || (x.state === "active" && x.secondsAgo < 120) ? s.dotBusy : ""}`} aria-hidden="true" />
                    <Link className={s.liveLabel} href={`/session/${encodeURIComponent(x.sessionId)}`} title={x.aiTitle ?? x.sessionId}>
                      {x.projectName} · {x.state === "active" ? "active" : x.state ?? "active"}
                    </Link>
                    <span className={s.liveCost}>{fmtUsd(x.totalCost)}</span>
                  </li>
                ))}
              </ul>
            )}
            <Link className={s.more} href="/sessions">Open sessions →</Link>
          </Card>

          <Card title="Needs attention">
            {!findings ? <Skeleton lines={3} height={40} /> : findings.length === 0 ? <EmptyState compact title="Nothing needs attention">No drift, limit hits or waste above thresholds.</EmptyState> : (
              <div className={s.findings}>
                {findings.map((x) => (
                  <Link key={x.title} href={x.href} className={[s.finding, x.tone !== "neutral" && s[x.tone]].filter(Boolean).join(" ")}>
                    <div className={s.findingTitle}>{x.title}{x.saving !== undefined && <> <Badge tone="good">Save up to ~{fmtCost(x.saving)}/mo</Badge></>}</div>
                    <div className={s.findingBody}>{x.body}</div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </Stack>
      </Grid>

      <Card title="Recent sessions" meta={<Link href="/sessions">All sessions →</Link>}>
        {!sessions ? <Skeleton lines={4} height={20} /> : (
          <DataTable
            caption="Most recent sessions"
            columns={columns}
            rows={sessions.slice(0, 8)}
            rowKey={(x) => x.sessionId}
            empty={<EmptyState compact title="No sessions in this range">Try a longer range or All projects.</EmptyState>}
          />
        )}
      </Card>

      <LongTermHistory />
    </>
  );
}
