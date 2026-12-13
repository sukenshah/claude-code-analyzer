"use client";

import { Grid, PageHeader, Tabs, useActiveTab, type TabDef, KpiCard, KpiRow } from "@/components/ui";
import { useApi } from "@/hooks/useRefresh";
import { useEfficiency } from "../insights/useEfficiency";
import { kv, ks } from "../insights/kpi";
import { fmtPct } from "../insights/shared";
import { ToolReliability } from "../insights/ToolReliability";
import { DenialsApiErrors } from "../insights/DenialsApiErrors";
import { ChurnedFiles } from "../insights/ChurnedFiles";
import { YourEdits } from "./YourEdits";
import { ApiRequests } from "../insights/ApiRequests";
import { OutcomesTab } from "./OutcomesTab";
import { RoiTab } from "./RoiTab";
import type { QualityData } from "./types";

const TABS: TabDef[] = [
  { id: "outcomes", label: "Outcomes" },
  { id: "roi", label: "ROI" },
  { id: "reliability", label: "Reliability" },
  { id: "churn", label: "Code churn" },
  { id: "api", label: "API requests" },
];

/** /quality: outcomes, return on spend, tool reliability, code churn and API request shape. Outcomes/ROI cover all time; the rest follow the filters. */
export function QualityReport() {
  const tab = useActiveTab(TABS);
  const { data: eff, error: effErr } = useEfficiency();
  const q = useApi<QualityData>("/api/quality");
  const totalCalls = eff?.toolReliability.reduce((a, t) => a + t.calls, 0) ?? 0;
  const totalErrors = eff?.toolReliability.reduce((a, t) => a + t.errors, 0) ?? 0;
  const rate = totalCalls > 0 ? (totalErrors / totalCalls) * 100 : 0;
  const denials = eff?.permissionDenials.reduce((a, d) => a + d.count, 0) ?? 0;

  return (
    <>
      <PageHeader title="Quality & Output" subtitle="Outcomes, friction and return on spend (all time); reliability, code churn and API requests follow the range and project filters." />
      <Tabs tabs={TABS} aria-label="Quality sections" />

      {tab === "outcomes" && <OutcomesTab data={q.data} error={q.error} />}
      {tab === "roi" && <RoiTab data={q.data} error={q.error} />}

      {tab === "reliability" && (
        <>
          <KpiRow>
            <KpiCard label="Tool calls" value={kv(eff, () => totalCalls.toLocaleString(), effErr)} sub="across the top tools" />
            <KpiCard label="Tool errors" value={kv(eff, () => totalErrors.toLocaleString(), effErr)} tone={totalErrors > 0 ? "warn" : "neutral"} sub={ks(eff, () => `${fmtPct(rate, 1)} error rate`)} />
            <KpiCard label="Permission denials" value={kv(eff, () => denials.toLocaleString(), effErr)} sub="tool calls denied" />
            <KpiCard label="API errors" value={kv(eff, (d) => d.apiErrors.toLocaleString(), effErr)} tone={eff && eff.apiErrors > 0 ? "bad" : "neutral"} sub="failed requests" />
          </KpiRow>
          <Grid>
            <ToolReliability data={eff?.toolReliability} error={effErr} errorRate={rate} />
            <DenialsApiErrors data={eff ? { permissionDenials: eff.permissionDenials, apiErrors: eff.apiErrors } : null} error={effErr} />
          </Grid>
        </>
      )}

      {tab === "churn" && (
        <>
          <KpiRow>
            <KpiCard label="Files edited" value={kv(eff, (d) => d.codeChurn.files.toLocaleString(), effErr)} sub={ks(eff, (d) => `${d.codeChurn.totalEdits.toLocaleString()} edits in ${d.codeChurn.sessionsWithChurn} sessions`)} />
            <KpiCard label="Thrash files" value={kv(eff, (d) => d.codeChurn.thrashFiles.toLocaleString(), effErr)} tone={eff && eff.codeChurn.thrashFiles > 0 ? "warn" : "neutral"} sub="a revert, or 5+ edits over 3+ prompts" />
            <KpiCard label="Reverts" value={kv(eff, (d) => d.codeChurn.totalReverts.toLocaleString(), effErr)} sub="edits undone" />
          </KpiRow>
          <ChurnedFiles data={eff?.codeChurn} error={effErr} />
          <YourEdits />
        </>
      )}

      {tab === "api" && (
        <>
          <KpiRow>
            <KpiCard label="API requests" value={kv(eff, (d) => d.apiRequests.requests.toLocaleString(), effErr)} sub={ks(eff, (d) => `${d.apiRequests.sessionsWithRequests} sessions`)} />
            <KpiCard label="Tools per request" value={kv(eff, (d) => String(d.apiRequests.avgToolCount), effErr)} sub={ks(eff, (d) => `max ${d.apiRequests.maxToolCount}`)} />
            <KpiCard label="With context edits" value={kv(eff, (d) => d.apiRequests.withContextEdits.toLocaleString(), effErr)} sub="context-management edits" />
          </KpiRow>
          <ApiRequests data={eff?.apiRequests} error={effErr} />
        </>
      )}
    </>
  );
}
