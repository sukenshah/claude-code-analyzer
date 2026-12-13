"use client";

import { Grid, KpiCard, KpiRow, PageHeader, Tabs, useActiveTab, type TabDef } from "@/components/ui";
import { useEfficiency } from "./useEfficiency";
import { kv, ks } from "./kpi";
import { fmtCost, fmtMs, fmtPct, fmtSec, fmtTokens } from "./shared";
import { ActivityHeatmap } from "./ActivityHeatmap";
import { TimeSplitSummary } from "./TimeSplitSummary";
import { LatencyBreakdown } from "./LatencyBreakdown";
import { SlowestTools } from "./SlowestTools";
import { LatencyTopSessions } from "./LatencyTopSessions";
import { ThinkingCard } from "./ThinkingCard";
import { TurnDuration } from "./TurnDuration";
import { TurnCadence } from "./TurnCadence";
import { QueuedMessages } from "./QueuedMessages";

const TABS: TabDef[] = [
  { id: "activity", label: "Activity" },
  { id: "latency", label: "Where time goes" },
  { id: "cadence", label: "Cadence & queue" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** /time: when you work, where agent time goes, and how fast turns and messages move. */
export function TimeReport() {
  const tab = useActiveTab(TABS);
  const { data: eff, error } = useEfficiency();

  const peak = eff
    ? eff.hourWeekday.flatMap((row, d) => row.map((c, h) => ({ d, h, cost: c.cost, turns: c.turns }))).sort((a, b) => b.cost - a.cost)[0]
    : null;

  return (
    <>
      <PageHeader title="Time & Activity" subtitle="When you work, where agent time goes, cadence and queued messages. Hours and weekdays are UTC." />
      <Tabs tabs={TABS} aria-label="Time sections" />

      {tab === "activity" && (
        <>
          <KpiRow>
            <KpiCard label="Busiest slot (UTC)" value={kv(eff, () => (peak && peak.cost > 0 ? `${DAYS[peak.d]} ${String(peak.h).padStart(2, "0")}:00` : "n/a"), error)} sub={ks(eff, () => (peak && peak.cost > 0 ? `${fmtCost(peak.cost)} · ${peak.turns.toLocaleString()} turns` : "No activity in range"))} />
            <KpiCard label="Median turn duration" value={kv(eff, (d) => (d.turnDuration.count > 0 ? fmtMs(d.turnDuration.medianMs) : "n/a"), error)} sub={ks(eff, (d) => (d.turnDuration.count > 0 ? `p90 ${fmtMs(d.turnDuration.p90Ms)} · ${d.turnDuration.count.toLocaleString()} measured` : "No turn-duration records"))} href="/time?tab=latency" />
            <KpiCard label="Agent working time" value={kv(eff, (d) => fmtMs(d.turnDuration.totalMs), error)} sub="Sum of measured turn durations" />
            <KpiCard label="Median turn gap" value={kv(eff, (d) => fmtSec(d.cadence.medianGapSec), error)} sub={ks(eff, (d) => `p90 ${fmtSec(d.cadence.p90GapSec)}`)} href="/time?tab=cadence" />
          </KpiRow>
          <ActivityHeatmap data={eff?.hourWeekday} error={error} />
          <TimeSplitSummary data={eff?.latency} error={error} href="/time?tab=latency" />
        </>
      )}

      {tab === "latency" && (
        <>
          <KpiRow>
            <KpiCard label="Thinking" value={kv(eff, (d) => fmtMs(d.latency.main.thinkingMs), error)} sub={ks(eff, (d) => `${fmtPct(d.latency.shares.thinking, 1)} of ${fmtMs(d.latency.turnWallMs)} wall time`)} />
            <KpiCard label="Tool-input streaming" value={kv(eff, (d) => fmtMs(d.latency.main.toolInputStreamMs), error)} sub={ks(eff, (d) => `${fmtPct(d.latency.shares.toolInputStream, 1)} · model writing tool arguments`)} />
            <KpiCard label="Tool execution" value={kv(eff, (d) => fmtMs(d.latency.main.toolExecWallMs), error)} sub={ks(eff, (d) => `${fmtPct(d.latency.shares.toolExec, 1)} · ${d.latency.main.toolExecCount.toLocaleString()} calls`)} />
            <KpiCard label="Thinking tokens" value={kv(eff, (d) => fmtTokens(d.thinking.thinkingTokens), error)} sub={ks(eff, (d) => `${fmtPct(d.thinking.share * 100, 1)} of output · ${fmtCost(d.thinking.estimatedCost)}`)} />
          </KpiRow>
          <Grid>
            <LatencyBreakdown data={eff?.latency} error={error} />
            <SlowestTools data={eff?.latency} error={error} />
            <ThinkingCard data={eff?.thinking} error={error} />
            <TurnDuration data={eff?.turnDuration} error={error} />
          </Grid>
          <LatencyTopSessions data={eff?.latency} error={error} />
        </>
      )}

      {tab === "cadence" && (
        <>
          <KpiRow>
            <KpiCard label="Median turn gap" value={kv(eff, (d) => fmtSec(d.cadence.medianGapSec), error)} sub={ks(eff, (d) => `${d.cadence.sampleCount.toLocaleString()} gaps measured`)} />
            <KpiCard label="p90 turn gap" value={kv(eff, (d) => fmtSec(d.cadence.p90GapSec), error)} />
            <KpiCard label="Queued while busy" value={kv(eff, (d) => d.queue.totalQueued.toLocaleString(), error)} sub={ks(eff, (d) => `${d.queue.sessionsWithQueue} sessions · typed by you`)} />
            <KpiCard label="Absorbed mid-turn" value={kv(eff, (d) => d.queue.absorbedMidTurn.toLocaleString(), error)} sub={ks(eff, (d) => `${d.queue.systemMessages.toLocaleString()} system messages`)} />
          </KpiRow>
          <Grid>
            <TurnCadence data={eff?.cadence} error={error} />
            <QueuedMessages data={eff?.queue} error={error} />
          </Grid>
        </>
      )}
    </>
  );
}
