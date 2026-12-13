"use client";

import { useState } from "react";
import Link from "next/link";
import { Callout, Card, DataTable, EmptyState, Grid, KpiCard, KpiRow, ShareBar, Badge, type Column } from "@/components/ui";
import { Loadable } from "../insights/Loadable";
import { kv, ks } from "../insights/kpi";
import { fmtCost, fmtPct, prettify, sessionHref } from "../insights/shared";
import { OutcomeBadge, countRows, fmtDuration, fmtNum } from "./shared";
import type { QualityData, QualitySession } from "./types";
import s from "./OutcomesTab.module.css";

const SMALL_SAMPLE = 10;

function Method({ g }: { g: QualityData["global"] }) {
  const [open, setOpen] = useState(false);
  return (
    <Card title="How these metrics are calculated" meta={<button type="button" className={s.toggle} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Hide" : "Show"}</button>}>
      {open ? (
        <>
          <p className={s.method}>After each session Claude Code writes a <strong>facet file</strong> to <code>~/.claude/usage-data/facets/</code> grading the session, plus a <strong>metadata file</strong> in <code>session-meta/</code> with raw activity counts. This page joins the two: scores are Claude&apos;s own judgement, activity figures are mechanical counts. Treat them as a directional signal.</p>
          <div className={s.formula}>successRate = (fully_achieved + mostly_achieved) / scoredSessions</div>
          <p className={s.method}>The denominator is sessions with a facet score ({g.scoredSessions} here); unscored sessions are excluded, not counted as failures.</p>
          <div className={s.formula}>frictionRate = sessionsWithAnyFriction / scoredSessions</div>
          <p className={s.method}>Friction events are moments where work did not go smoothly (wrong approach, rejected action, buggy code, interruption). A session counts once if it has any. High friction is not inherently bad.</p>
        </>
      ) : (
        <p className={s.method}>Success rate and friction come from Claude&apos;s own grading of each transcript; commits, lines and interruptions are summed from session metadata.</p>
      )}
    </Card>
  );
}

/** /quality, Outcomes tab. */
export function OutcomesTab({ data, error }: { data: QualityData | null; error: string | null }) {
  const g = data?.global;
  const n = g?.scoredSessions ?? 0;
  const noData = data && !data.hasData;

  const cols: Column<QualitySession>[] = [
    { key: "s", header: "Session", truncate: true, render: (r) => <Link className={s.link} href={sessionHref(r.sessionId)}>{r.title.length > 80 ? `${r.title.slice(0, 80)}…` : r.title}</Link> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "o", header: "Outcome", render: (r) => <OutcomeBadge outcome={r.outcome} /> },
    { key: "h", header: "Helpfulness", render: (r) => (r.helpfulness ? prettify(r.helpfulness) : "n/a") },
    { key: "f", header: "Friction", render: (r) => (r.friction.length > 0 ? r.friction.map(prettify).join(", ") : <span className={s.muted}>None</span>) },
    { key: "d", header: "Duration", numeric: true, render: (r) => fmtDuration(r.durationMinutes) },
    { key: "c", header: "Commits", numeric: true, render: (r) => r.gitCommits },
    { key: "co", header: "Cost", numeric: true, strong: true, render: (r) => (r.cost === null ? "n/a" : fmtCost(r.cost)) },
  ];

  if (noData) {
    return <Card><EmptyState title="No session-quality data">Nothing found in <code>~/.claude/usage-data/</code>. Claude Code writes facet files automatically over time; run /insights to score sessions.</EmptyState></Card>;
  }

  return (
    <>
      {data && n < SMALL_SAMPLE && (
        <Callout tone="warn" title={`Based on ${n} scored session${n === 1 ? "" : "s"} (n=${n}).`}>Small samples swing wildly. Run /insights in Claude Code to score more sessions.</Callout>
      )}
      <KpiRow>
        <KpiCard label="Success rate" value={kv(g, (d) => fmtPct(d.successRate), error)} tone={g && g.scoredSessions >= SMALL_SAMPLE ? (g.successRate >= 70 ? "ok" : "warn") : "neutral"} sub={ks(g, (d) => `fully + mostly achieved · ${d.scoredSessions} scored`)} />
        <KpiCard label="Friction rate" value={kv(g, (d) => fmtPct(d.frictionRate, 1), error)} tone={g && g.frictionRate > 50 && g.scoredSessions >= SMALL_SAMPLE ? "warn" : "neutral"} sub={ks(g, (d) => `${Math.round((d.frictionRate / 100) * d.scoredSessions)} of ${d.scoredSessions} sessions`)} />
        <KpiCard label="Commits" value={kv(g, (d) => d.totalCommits.toLocaleString(), error)} sub={ks(g, (d) => `${d.totalPushes} pushes`)} />
        <KpiCard label="Lines changed" value={kv(g, (d) => `+${fmtNum(d.totalLinesAdded)} / -${fmtNum(d.totalLinesRemoved)}`, error)} sub={ks(g, (d) => `${d.totalFilesModified} files modified`)} />
      </KpiRow>

      <div className={s.stack}>
        <Grid>
          <Card span={6} title="Outcome distribution" subtitle={data ? `${n} scored sessions` : undefined}>
            <Loadable data={data} error={error} isEmpty={(d) => Object.keys(d.outcomeCounts).length === 0} emptyTitle="No outcomes scored">
              {(d) => <ShareBar aria-label="Outcome distribution" rows={countRows(d.outcomeCounts)} format={(v) => String(v)} />}
            </Loadable>
          </Card>
          <Card span={6} title="Friction types" subtitle={g ? `${Math.round((g.frictionRate / 100) * g.scoredSessions)} of ${g.scoredSessions} sessions had friction` : undefined}>
            <Loadable data={data} error={error} isEmpty={(d) => Object.keys(d.frictionCounts).length === 0} emptyTitle="No friction recorded">
              {(d) => <ShareBar aria-label="Friction types" rows={countRows(d.frictionCounts, "var(--m4)")} format={(v) => String(v)} showPct={false} />}
            </Loadable>
          </Card>
          <Card span={6} title="Goal categories" subtitle="By number of sessions">
            <Loadable data={data} error={error} isEmpty={(d) => d.topGoalCategories.length === 0} emptyTitle="No goal categories">
              {(d) => <ShareBar aria-label="Goal categories" rows={d.topGoalCategories.map((x) => ({ key: x.name, label: prettify(x.name), value: x.count, color: "var(--m2)" }))} format={(v) => String(v)} showPct={false} />}
            </Loadable>
          </Card>
          <Card span={6} title="Claude helpfulness" subtitle="Rated per scored session">
            <Loadable data={data} error={error} isEmpty={(d) => Object.keys(d.helpfulnessCounts).length === 0} emptyTitle="No helpfulness ratings">
              {(d) => <ShareBar aria-label="Helpfulness" rows={countRows(d.helpfulnessCounts, "var(--m3)")} format={(v) => String(v)} />}
            </Loadable>
          </Card>
        </Grid>

        <Card title="Feature adoption" subtitle={g ? `Share of the ${g.metaSessions} sessions with activity metadata that used each capability` : undefined}>
          <Loadable data={data} error={error} isEmpty={(d) => d.featureAdoption.length === 0} emptyTitle="No feature data" lines={2}>
            {(d) => (
              <div className={s.chips}>
                {d.featureAdoption.map((f) => (
                  <span key={f.name} className={s.chip}>{f.name}<span className={s.chipValue}>{f.count} · {fmtPct(f.pct)}</span></span>
                ))}
              </div>
            )}
          </Loadable>
        </Card>

        <Card title="Recent scored sessions" subtitle={data ? `${data.recentSessions.length} of ${n}` : undefined}>
          <Loadable data={data} error={error} isEmpty={(d) => d.recentSessions.length === 0} emptyTitle="No scored sessions">
            {(d) => <DataTable caption="Recent scored sessions" columns={cols} rows={d.recentSessions} rowKey={(r) => r.sessionId} />}
          </Loadable>
        </Card>

        {data && data.frictionFeed.length > 0 && (
          <Card title="What went wrong" subtitle="Claude's own notes on where each session hit friction, most friction-heavy first">
            <ul className={s.feed}>
              {data.frictionFeed.map((fr) => (
                <li key={fr.sessionId} className={s.feedItem}>
                  <div className={s.feedHead}>
                    <Link className={s.link} href={sessionHref(fr.sessionId)}>{fr.projectName}</Link>
                    <OutcomeBadge outcome={fr.outcome} />
                    {fr.frictionTypes.map((t) => <Badge key={t} tone="warn">{prettify(t)}</Badge>)}
                  </div>
                  <p className={s.feedDetail}>{fr.detail}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {g && <Method g={g} />}
      </div>
    </>
  );
}
