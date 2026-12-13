"use client";

import Link from "next/link";
import type { ContextTax, ContextTaxSession, ContextTaxSource } from "@claude-analyzer/analyzer";
import { Card, DataTable, EmptyState, KpiCard, KpiRow, type Column } from "@/components/ui";
import { useApi } from "@/hooks/useRefresh";
import { useFilters, withFilters } from "@/hooks/useFilters";
import { Loadable } from "../insights/Loadable";
import { kv, ks } from "../insights/kpi";
import { fmtCost, fmtPct, fmtTokens, sessionHref } from "../insights/shared";
import s from "./ContextTaxTab.module.css";

const KIND_LABEL: Record<string, string> = { hook: "Hook", tools: "Tool listing", mcp: "MCP instructions", agents: "Agent listing", skills: "Skill listing", instructions: "CLAUDE.md / memory" };

function ShareCell({ share }: { share: number }) {
  return (
    <span className={s.shareCell}>
      <span className={s.track} aria-hidden><span className={s.fill} style={{ width: `${Math.min(100, share * 100)}%` }} /></span>
      <span className={s.pct}>{fmtPct(share * 100, share < 0.1 ? 1 : 0)}</span>
    </span>
  );
}

const sourceLabel = (r: ContextTaxSource) => `${KIND_LABEL[r.kind] ?? r.kind}: ${r.name}${r.event ? ` (${r.event})` : ""}`;

/** /context, Context tax tab: tokens Claude Code injects besides your prompt (hooks, listings, MCP instructions, CLAUDE.md), priced as cache-write once + cache-read per later turn. */
export function ContextTaxTab() {
  const f = useFilters();
  const { data, error } = useApi<ContextTax>(withFilters("/api/context-tax", f.query));
  const top = data?.topSource ?? null;

  const srcCols: Column<ContextTaxSource>[] = [
    { key: "k", header: "Source", truncate: true, render: (r) => <span title={sourceLabel(r)}>{KIND_LABEL[r.kind] ?? r.kind}: <span className={s.mono}>{r.name}</span>{r.event ? <span className={s.muted}> ({r.event})</span> : null}</span> },
    { key: "n", header: "Injections", numeric: true, render: (r) => r.injections.toLocaleString() },
    { key: "s", header: "Sessions", numeric: true, render: (r) => r.sessions.toLocaleString() },
    { key: "t", header: "Tokens", numeric: true, render: (r) => fmtTokens(r.tokens) },
    { key: "a", header: "Avg / injection", numeric: true, render: (r) => fmtTokens(r.avgTokensPerInjection) },
    { key: "c", header: "Cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
    { key: "p", header: "Share", width: 200, render: (r) => <ShareCell share={r.share} /> },
  ];
  const sessCols: Column<ContextTaxSession>[] = [
    { key: "t", header: "Session", truncate: true, render: (r) => <Link className={s.link} href={sessionHref(r.sessionId)}>{r.title ?? `${r.sessionId.slice(0, 8)}…`}</Link> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "n", header: "Prompts", numeric: true, render: (r) => r.prompts.toLocaleString() },
    { key: "tk", header: "Tokens", numeric: true, render: (r) => fmtTokens(r.tokens) },
    { key: "c", header: "Tax", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
    { key: "sh", header: "Of session", numeric: true, render: (r) => fmtPct(r.share * 100, 1) },
    { key: "top", header: "Top source", truncate: true, render: (r) => r.topSource ?? "n/a" },
  ];

  return (
    <div className={s.stack}>
      <KpiRow>
        <KpiCard label="Context tax" value={kv(data, (d) => fmtCost(d.totalCost), error)} sub={ks(data, (d) => `${fmtPct(d.share * 100, 1)} of ${fmtCost(d.spend)} spend`)} tone={data && data.share > 0.1 ? "warn" : "neutral"} />
        <KpiCard label="Tokens per prompt" value={kv(data, (d) => `~${fmtTokens(d.tokensPerPrompt)}`, error)} sub={ks(data, (d) => `${fmtCost(d.costPerPrompt)} per prompt · ${d.prompts.toLocaleString()} prompts`)} />
        <KpiCard label="Top source" value={kv(data, () => (top ? top.name : "n/a"), error)} sub={ks(data, () => (top ? `${KIND_LABEL[top.kind] ?? top.kind} · ${fmtCost(top.cost)} · ${fmtPct(top.share * 100)} of tax` : "no injections logged"))} />
        <KpiCard label="Sessions with tax" value={kv(data, (d) => d.sessionsWithTax.toLocaleString(), error)} sub={ks(data, (d) => `of ${d.sessionsInScope.toLocaleString()} sessions`)} />
      </KpiRow>

      <Card title="By source" subtitle="What costs most per prompt: plugin hooks, MCP servers, tool and agent listings, skill listing, CLAUDE.md" meta={data && data.sources.length > 25 ? "Top 25" : undefined}>
        <Loadable data={data} error={error} isEmpty={(d) => d.sources.length === 0} emptyTitle="No injected context logged" emptyHint="Older logs do not record hook, tool-listing or MCP-instruction attachments.">
          {(d) => (
            <>
              <DataTable caption="Context tax by source" columns={srcCols} rows={d.sources.slice(0, 25)} rowKey={(r) => r.key} empty={<EmptyState compact title="No sources" />} />
              <p className={s.note}>Each injection is priced as one cache write plus a cache read on every later turn of the same thread. One-time sources (listings, SessionStart hooks, CLAUDE.md) occur once; UserPromptSubmit hooks occur every prompt. Estimate: ignores cache expiry rebuilds and compaction.</p>
            </>
          )}
        </Loadable>
      </Card>

      <Card title="By session" subtitle="Highest tax first" meta={data && data.sessions.length > 25 ? "Top 25" : undefined}>
        <Loadable data={data} error={error} isEmpty={(d) => d.sessions.length === 0} emptyTitle="No sessions with injected context">
          {(d) => <DataTable caption="Context tax by session" columns={sessCols} rows={d.sessions.slice(0, 25)} rowKey={(r) => r.sessionId} />}
        </Loadable>
      </Card>
    </div>
  );
}
