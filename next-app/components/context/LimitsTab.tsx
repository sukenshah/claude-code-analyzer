"use client";

import Link from "next/link";
import { Badge, Callout, Card, DataTable, EmptyState, KpiCard, KpiRow, Skeleton, type BadgeTone, type Column } from "@/components/ui";
import { useApi } from "@/hooks/useRefresh";
import type { InstructionLoadAnalytics, ProjectInstructionLoads } from "@/lib/types";
import { Loadable } from "../insights/Loadable";
import { kv, ks } from "../insights/kpi";
import { fmtCost, fmtPct, fmtTokens, type Efficiency } from "../insights/shared";
import s from "./LimitsTab.module.css";

interface ProjectRow { projectKey: string; projectName: string; totalSessions: number; limitHitCount: number; sessionsWithLimitHit: number; compactionCount: number; sessionsWithBothLimitAndCompaction: number; claudeMdTokens: number; claudeMdCostPerSession: number; totalCost: number }
interface SessionRow { sessionId: string; projectKey: string; projectName: string; aiTitle: string | null; limitHitCount: number; compactionCount: number; totalCost: number; firstTimestamp: string }
interface LimitData {
  globalStats: { totalLimitHits: number; totalSessions: number; sessionsWithLimitHit: number; sessionsWithBothLimitAndCompaction: number };
  projectBreakdown: ProjectRow[];
  topSessions: SessionRow[];
}

/** What most likely drives limit hits in a project. */
function diagnosis(row: ProjectRow): { label: string; tone: BadgeTone } | null {
  if (row.limitHitCount === 0) return null;
  const bloat = row.claudeMdTokens > 4000;
  const compactionRatio = row.compactionCount / row.limitHitCount;
  const bothRatio = row.sessionsWithLimitHit > 0 ? row.sessionsWithBothLimitAndCompaction / row.sessionsWithLimitHit : 0;
  if (bloat && bothRatio < 0.5) return { label: "Possible CLAUDE.md bloat", tone: "warn" };
  if (compactionRatio > 1.5 || bothRatio > 0.7) return { label: "Overly long sessions", tone: "accent" };
  if (bloat) return { label: "CLAUDE.md bloat + long sessions", tone: "warn" };
  return { label: "Long sessions", tone: "accent" };
}

const fmtDate = (ts: string) => (ts ? new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "n/a");
const signed = (n: number) => `${n >= 0 ? "+" : "-"}${fmtTokens(Math.abs(n))}`;

/** Diverging bar centred on the disk estimate: extends left when the loaded size is smaller, right when larger (full half = 100%). */
function DeltaBar({ pct }: { pct: number }) {
  const w = Math.min(100, Math.abs(pct)) / 2;
  return (
    <span className={s.diverge} role="img" aria-label={`${pct >= 0 ? "+" : ""}${pct.toFixed(0)}% versus the disk estimate`}>
      <span className={s.axis} />
      {pct < 0 ? <span className={s.barLow} style={{ width: `${w}%` }} /> : <span className={s.barHigh} style={{ width: `${w}%` }} />}
    </span>
  );
}

/** /context, Limits tab. Data: /api/context-limit, /api/instruction-loads (all time) and the shared efficiency context stats. */
export function LimitsTab({ eff, effError }: { eff: Efficiency | null | undefined; effError?: string | null }) {
  const lim = useApi<LimitData>("/api/context-limit");
  const loads = useApi<InstructionLoadAnalytics>("/api/instruction-loads");
  const g = lim.data?.globalStats;
  const withLogs = loads.data?.projects.filter((p) => p.hasLogs) ?? [];
  const totals = loads.data?.totals;
  const loadedAvg = withLogs.length > 0 && totals && totals.sessionsWithLoads > 0
    ? withLogs.reduce((a, p) => a + p.avgSessionClaudeMdTokens * p.sessionsWithLoads, 0) / totals.sessionsWithLoads
    : null;
  const pctAffected = g && g.totalSessions > 0 ? (g.sessionsWithLimitHit / g.totalSessions) * 100 : 0;
  const hits = (lim.data?.projectBreakdown ?? []).filter((p) => p.limitHitCount > 0);
  const maxHits = hits[0]?.limitHitCount ?? 1;

  const projCols: Column<ProjectRow>[] = [
    { key: "p", header: "Project", truncate: true, render: (r) => <Link className={s.link} href={`/project/${encodeURIComponent(r.projectKey)}`}>{r.projectName}</Link> },
    { key: "h", header: "Limit hits", numeric: true, strong: true, render: (r) => <span className={s.bad}>{r.limitHitCount}</span> },
    { key: "sh", header: "Sessions hit", numeric: true, render: (r) => `${r.sessionsWithLimitHit}/${r.totalSessions}` },
    { key: "c", header: "Compactions", numeric: true, render: (r) => r.compactionCount.toLocaleString() },
    { key: "m", header: "CLAUDE.md", numeric: true, render: (r) => (r.claudeMdTokens > 0 ? `${fmtTokens(r.claudeMdTokens)} · ${fmtCost(r.claudeMdCostPerSession)}/session` : "n/a") },
    { key: "d", header: "Diagnosis", render: (r) => { const d = diagnosis(r); return d ? <Badge tone={d.tone}>{d.label}</Badge> : <span className={s.muted}>n/a</span>; } },
  ];
  const sessCols: Column<SessionRow>[] = [
    { key: "s", header: "Session", truncate: true, render: (r) => <Link className={s.link} href={`/session/${encodeURIComponent(r.sessionId)}`}>{r.aiTitle ?? `${r.sessionId.slice(0, 8)}…`}</Link> },
    { key: "p", header: "Project", truncate: true, render: (r) => <Link className={s.link} href={`/project/${encodeURIComponent(r.projectKey)}`}>{r.projectName}</Link> },
    { key: "h", header: "Hits", numeric: true, strong: true, render: (r) => <span className={s.bad}>{r.limitHitCount}</span> },
    { key: "c", header: "Compactions", numeric: true, render: (r) => (r.compactionCount > 0 ? r.compactionCount : "n/a") },
    { key: "co", header: "Cost", numeric: true, render: (r) => fmtCost(r.totalCost) },
    { key: "d", header: "Date", numeric: true, render: (r) => fmtDate(r.firstTimestamp) },
  ];
  const loadCols: Column<ProjectInstructionLoads>[] = [
    { key: "p", header: "Project", truncate: true, render: (r) => <Link className={s.link} href={`/project/${encodeURIComponent(r.projectKey)}`}>{r.projectName}</Link> },
    { key: "e", header: "Disk estimate", numeric: true, render: (r) => (r.estimatedTokens > 0 ? fmtTokens(r.estimatedTokens) : "n/a") },
    { key: "a", header: "Actual loaded", numeric: true, strong: true, render: (r) => fmtTokens(r.avgSessionClaudeMdTokens) },
    { key: "d", header: "Delta", numeric: true, render: (r) => (r.deltaTokens === null ? "n/a" : `${signed(r.deltaTokens)}${r.deltaPct !== null ? ` · ${r.deltaPct >= 0 ? "+" : ""}${r.deltaPct.toFixed(0)}%` : ""}`) },
    { key: "b", header: "Versus estimate", width: 200, render: (r) => (r.deltaPct === null ? <span className={s.muted}>no estimate</span> : <DeltaBar pct={r.deltaPct} />) },
    { key: "n", header: "Note", render: (r) => (r.avgSessionReinjectedTokens > 0 ? `${fmtTokens(r.avgSessionReinjectedTokens)} re-injected` : <span className={s.muted}>n/a</span>) },
  ];

  return (
    <>
      <KpiRow>
        <KpiCard label="Context-limit hits" value={kv(g, (d) => d.totalLimitHits.toLocaleString(), lim.error)} tone={g && g.totalLimitHits > 0 ? "bad" : "neutral"} sub={ks(g, (d) => `across ${d.sessionsWithLimitHit} sessions`)} />
        <KpiCard label="Sessions affected" value={kv(g, (d) => `${d.sessionsWithLimitHit} / ${d.totalSessions}`, lim.error)} sub={ks(g, () => `${fmtPct(pctAffected)} hit the limit at least once`)} />
        <KpiCard label="Context size" value={kv(eff, (d) => `${fmtTokens(d.context.medianTokens ?? 0)} median`, effError)} sub={ks(eff, (d) => `p90 ${fmtTokens(d.context.p90Tokens ?? 0)} · max ${fmtTokens(d.context.maxTokens ?? 0)}`)} href="/context?tab=size" />
        <KpiCard label="CLAUDE.md actual" value={kv(loads.data, () => (loadedAvg !== null ? `~${fmtTokens(loadedAvg)}` : "n/a"), loads.error)} sub="tokens per session, as loaded" href="/context?tab=instructions" />
      </KpiRow>

      <div className={s.stack}>
        <Callout title="What causes limit hits?">
          <ul className={s.causes}>
            <li className={s.cause}><div className={s.causeTitle}>Long single sessions</div><p className={s.causeText}>Context grows every turn and rarely drops before the window fills. Split work across sessions at natural breakpoints.</p></li>
            <li className={s.cause}><div className={s.causeTitle}>Heavy fixed overhead</div><p className={s.causeText}>A large CLAUDE.md and skill listing load into every session before any work starts. Trim unused sections.</p></li>
            <li className={s.cause}><div className={s.causeTitle}>Compaction too late</div><p className={s.causeText}>Auto compaction fires near the ceiling, so one large tool result can still push a turn over the limit.</p></li>
          </ul>
        </Callout>

        {lim.error && <Card><EmptyState error title="Could not load limit data">{lim.error}</EmptyState></Card>}
        {!lim.error && !lim.data && <Card><Skeleton lines={5} height={18} /></Card>}
        {g && g.totalLimitHits === 0 && <Card><EmptyState title="No context-limit events">No session has hit the context window limit.</EmptyState></Card>}

        {lim.data && g && g.totalLimitHits > 0 && (
          <>
            <Card title="Projects by limit hits" subtitle={`${hits.length} projects affected · all time · ${g.sessionsWithBothLimitAndCompaction} of ${g.sessionsWithLimitHit} affected sessions also compacted`}>
              <DataTable caption="Projects by limit hits" columns={projCols} rows={hits} rowKey={(r) => r.projectKey} />
              <p className={s.note}>Top project: {hits[0]?.projectName} with {maxHits} hits.</p>
            </Card>
            <Card title="Sessions that hit the limit" subtitle={`${lim.data.topSessions.length} sessions, most hits first`}>
              <DataTable caption="Sessions that hit the limit" columns={sessCols} rows={lim.data.topSessions} rowKey={(r) => r.sessionId} />
            </Card>
          </>
        )}

        <Card title="Actual loads vs disk estimate" subtitle="CLAUDE.md tokens per session: what Claude Code logged as loaded versus the CLAUDE.md files found on disk">
          <Loadable data={loads.data} error={loads.error} isEmpty={() => withLogs.length === 0} emptyTitle="No instruction loads logged" emptyHint="The disk estimate is used instead.">
            {() => (
              <>
                <DataTable caption="Actual loads versus disk estimate" columns={loadCols} rows={withLogs.slice(0, 20)} rowKey={(r) => r.projectKey} />
                <p className={s.note}>Bars extend left (accent) when the loaded size is smaller than the disk estimate and right (warning) when larger; a full half is 100%. Projects without logged loads fall back to the estimate.</p>
              </>
            )}
          </Loadable>
        </Card>
      </div>
    </>
  );
}
