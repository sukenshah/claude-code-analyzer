"use client";

import { useEffect, useMemo, useState } from "react";
import { safeHref } from "@/lib/url";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, fmtCost, fmtTokens } from "@/lib/api";
import type { SessionDetail, SubagentInfo, RawMessage, TurnRecord } from "@/lib/types";
import { PageHeader, Tabs, useActiveTab, KpiRow, KpiCard, Card, Grid, DataTable, Badge, EmptyState, Skeleton, type TabDef, type Column } from "@/components/ui";
import { TokenBar } from "./TokenBar";
import { SessionTimeline } from "./SessionTimeline";
import { usePagination, Pagination } from "./Pagination";
import { MessageList, type PromptStats } from "./session/MessageList";
import s from "./session/SessionPage.module.css";

function computePromptStats(
  messages: RawMessage[],
  allTurns: TurnRecord[],
): Map<string, PromptStats> {
  // Use timestamps to attribute ALL turns (including subagents) to user prompts.
  // UUID matching only covers main-session turns; subagent turn UUIDs never appear
  // in the main JSONL messages, so their costs would otherwise be silently dropped.
  const headers = messages
    .filter((m) => m.type === "user" || m.type === "summary")
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  if (headers.length === 0 || allTurns.length === 0) return new Map();

  const result = new Map<string, PromptStats>();

  for (let i = 0; i < headers.length; i++) {
    const from = headers[i].timestamp;
    const to = headers[i + 1]?.timestamp ?? null;

    const groupTurns = allTurns.filter(
      (t) => t.timestamp >= from && (to === null || t.timestamp < to),
    );

    if (groupTurns.length === 0) continue;

    const models = [...new Set(groupTurns.map((t) => t.model))];
    const input = groupTurns.reduce((s, t) => s + t.usage.input_tokens, 0);
    const output = groupTurns.reduce((s, t) => s + t.usage.output_tokens, 0);
    const cacheWrite = groupTurns.reduce((s, t) => s + t.usage.cache_creation_input_tokens, 0);
    const cacheRead = groupTurns.reduce((s, t) => s + t.usage.cache_read_input_tokens, 0);
    const cost = groupTurns.reduce((s, t) => s + t.cost.totalCost, 0);
    const total = input + output + cacheWrite + cacheRead;
    result.set(headers[i].uuid, {
      models, input, output, cacheWrite, cacheRead,
      cacheHitPct: total > 0 ? (cacheRead / total) * 100 : 0,
      cost, turnCount: groupTurns.length,
    });
  }

  return result;
}


function medianOf(xs: number[]): number {
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
}
function fmtDurMs(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)} h`;
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)} min`;
  return `${(ms / 1000).toFixed(1)}s`;
}

type MsgFilter = "all" | "user" | "assistant" | "system" | "summary" | "output";

export function SessionPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<RawMessage[] | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [msgFilter, setMsgFilter] = useState<MsgFilter>("all");
  const [msgSearch, setMsgSearch] = useState("");
  const [msgOrder, setMsgOrder] = useState<"asc" | "desc">("asc");

  useEffect(() => {
    if (!id) return;
    api.session(id).then(setSession).catch((e) => setError(String(e)));
  }, [id]);

  useEffect(() => {
    if (!id) return;
    setMessagesLoading(true);
    api.sessionMessages(id)
      .then(setMessages)
      .catch(() => setMessages([]))
      .finally(() => setMessagesLoading(false));
  }, [id]);

  const topLevelTurns = session ? session.turns.filter((t) => !t.isSubagent) : [];
  const turnByUuid = new Map(topLevelTurns.map((t) => [t.uuid, t]));
  const subagentTurns = session ? session.turns.filter((t) => t.isSubagent) : [];
  const subagentIds = [...new Set(subagentTurns.map((t) => t.agentId).filter(Boolean))] as string[];

  const promptStatsMap = useMemo(
    () => computePromptStats(messages ?? [], session?.turns ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, session],
  );

  const filteredMessages = (messages ?? []).filter((m) => {
    const typeMatch = msgFilter === "all" || (msgFilter === "output" ? m.type === "tool_output" : m.type === msgFilter);
    if (!typeMatch) return false;
    if (!msgSearch) return true;
    const q = msgSearch.toLowerCase();
    return [m.text, m.command, m.hookResult, m.systemCaveat, m.toolName].some((v) => v?.toLowerCase().includes(q));
  });
  const orderedMessages = msgOrder === "asc" ? filteredMessages : [...filteredMessages].reverse();
  const { page: msgPage, setPage: setMsgPage, paged: pagedMessages, total: msgTotal } = usePagination(orderedMessages);

  const modeSpend = useMemo(() => {
    const tl = [...(session?.meta.permissionTimeline ?? [])].sort((a, b) => a.ts.localeCompare(b.ts));
    const by = new Map<string, { turns: number; cost: number }>();
    if (!session || tl.length === 0) return [];
    let idx = -1;
    for (const t of [...session.turns].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
      while (idx + 1 < tl.length && tl[idx + 1]!.ts <= t.timestamp) idx++;
      const mode = idx >= 0 ? tl[idx]!.mode : tl[0]!.mode;
      const r = by.get(mode) ?? { turns: 0, cost: 0 };
      r.turns++; r.cost += t.cost.totalCost; by.set(mode, r);
    }
    return [...by.entries()].map(([mode, r]) => ({ mode, ...r })).sort((a, b) => b.cost - a.cost);
  }, [session]);

  const churnRows = useMemo(() => {
    if (!session) return [];
    const byPrompt = new Map<string, number>();
    for (const t of session.turns) if (t.promptId) byPrompt.set(t.promptId, (byPrompt.get(t.promptId) ?? 0) + t.cost.totalCost);
    return (session.meta.fileChurn ?? []).filter((e) => e.edits > 0).slice(0, 15).map((e) => ({
      path: e.path, edits: e.edits, prompts: e.prompts.length, snapshots: e.snapshots, reverts: e.reverts,
      cost: e.prompts.reduce((a, p) => a + (byPrompt.get(p) ?? 0), 0),
      thrash: e.reverts > 0 || (e.edits >= 5 && e.prompts.length >= 3),
    }));
  }, [session]);

  const artifacts = session?.meta.artifacts ?? [];
  const tabs: TabDef[] = [
    { id: "overview", label: "Overview" },
    { id: "story", label: "Story" },
    { id: "turns", label: "Turns", count: messages?.length },
    { id: "subagents", label: "Subagents", count: subagentIds.length || undefined },
    { id: "files", label: "Files & artifacts", count: churnRows.length + artifacts.length || undefined },
  ];
  const tab = useActiveTab(tabs);

  if (error) return <><PageHeader title="Session" range={false} projectFilter={false} refresh={false} /><EmptyState error title="Could not load session">{error}</EmptyState></>;
  if (!session) return (
    <>
      <PageHeader title="Session" range={false} projectFilter={false} refresh={false} />
      <KpiRow>{[0, 1, 2, 3].map((i) => <KpiCard key={i} label="Loading" value={<Skeleton width={90} height={30} />} />)}</KpiRow>
    </>
  );

  const totalCostBreakdown = {
    inputCost: session.turns.reduce((a, t) => a + t.cost.inputCost, 0),
    outputCost: session.turns.reduce((a, t) => a + t.cost.outputCost, 0),
    cacheWriteCost: session.turns.reduce((a, t) => a + t.cost.cacheWriteCost, 0),
    cacheReadCost: session.turns.reduce((a, t) => a + t.cost.cacheReadCost, 0),
  };
  // Claude Code's own cost report, reconciled server-side against the turns it covers.
  const rec = session.reconciliation ?? null;
  const m = session.meta;
  const durMs = Date.parse(session.lastTimestamp) - Date.parse(session.firstTimestamp);
  const driftWarn = rec ? Math.abs(rec.deltaPct) > (session.driftThresholdPct ?? 5) : false;
  const mcpCalls = Object.entries(m.mcpToolCalls ?? {}).sort((a, b) => b[1] - a[1]);

  return (
    <>
      <PageHeader
        title={m.aiTitle ?? "Session"}
        subtitle={<span className={s.sub}><Link href={`/project/${encodeURIComponent(session.projectKey)}`}>{session.projectName}</Link> · {session.lastTimestamp.slice(0, 16).replace("T", " ")} · <span className={s.id}>{session.sessionId}</span></span>}
        range={false} projectFilter={false} refresh={false}
      />
      <Tabs tabs={tabs} aria-label="Session sections" />

      {tab === "overview" && (
        <div className={s.panel}>
          <KpiRow>
            <KpiCard
              label="Cost" value={fmtCost(session.totalCost)}
              sub={rec ? `Claude Code reported ${fmtCost(rec.reportedCost)} (${rec.deltaPct >= 0 ? "+" : ""}${rec.deltaPct.toFixed(1)}%${rec.unreportedTailCost > 0.005 ? ` · ${fmtCost(rec.unreportedTailCost)} not reported` : ""})` : "no cost-state to reconcile"}
              tone={driftWarn ? "warn" : "neutral"}
              title="Computed from tokens vs Claude Code's own cost for this session"
            />
            <KpiCard label="API turns" value={String(topLevelTurns.length)} sub={`${fmtTokens(session.totals.output_tokens)} output tokens`} />
            <KpiCard label="Subagents" value={subagentIds.length ? String(subagentIds.length) : "-"} sub={subagentIds.length ? `${subagentTurns.length} subagent turns` : "none spawned"} />
            <KpiCard label="Duration" value={Number.isFinite(durMs) && durMs >= 0 ? fmtDurMs(durMs) : "-"} sub="first to last record" />
            {m.limitHitCount > 0 && <KpiCard label="Limit hits" value={`${m.limitHitCount}x`} tone="bad" sub="context window maxed" />}
          </KpiRow>

          <Grid>
            <Card span={12} title="Token breakdown">
              <TokenBar usage={session.totals} costs={totalCostBreakdown} />
            </Card>
            <Card span={12} title="Session info">
              <dl className={s.facts}>
                {m.entrypoint && <Fact label="Client">{m.entrypoint}</Fact>}
                {m.gitBranch && <Fact label="Git branch"><span className={s.mono}>{m.gitBranch}</span></Fact>}
                {m.permissionMode && <Fact label="Permission mode">{m.permissionMode}</Fact>}
                {m.version && <Fact label="Claude Code version"><span className={s.mono}>{m.version}</span></Fact>}
                {(m.turnDurationsMs?.length ?? 0) > 0 && <Fact label="Median turn duration">{fmtDurMs(medianOf(m.turnDurationsMs ?? []))}</Fact>}
                {(m.apiErrorCount ?? 0) > 0 && <Fact label="API errors">{m.apiErrorCount}</Fact>}
                {(m.scheduledFires?.length ?? 0) > 0 && <Fact label="Scheduled fires">{m.scheduledFires!.length}</Fact>}
                {(m.backgroundTasks?.length ?? 0) > 0 && (
                  <Fact label="Background tasks">
                    {m.backgroundTasks!.length} · {m.backgroundTasks!.filter((t) => t.status === "completed").length} completed
                    · {m.backgroundTasks!.filter((t) => ["failed", "killed", "error", "timeout"].includes(t.status)).length} failed
                  </Fact>
                )}
                {m.latency?.main && (m.latency.main.thinkingMs > 0 || m.latency.main.toolExecMs > 0 || m.latency.subagent.toolExecMs > 0) && (
                  <Fact label="Time" wide>
                    thinking {fmtDurMs(m.latency.main.thinkingMs)} · tool exec {fmtDurMs(m.latency.main.toolExecWallMs)} wall
                    {m.latency.main.toolExecMs > m.latency.main.toolExecWallMs ? ` (${fmtDurMs(m.latency.main.toolExecMs)} summed)` : ""}
                    {m.latency.subagent.thinkingMs > 0 || m.latency.subagent.toolExecMs > 0
                      ? ` · subagents (parallel): thinking ${fmtDurMs(m.latency.subagent.thinkingMs)}, tool exec ${fmtDurMs(m.latency.subagent.toolExecWallMs)}`
                      : ""}
                  </Fact>
                )}
                {(m.permissionTimeline?.length ?? 0) > 0 && (
                  <Fact label="Mode timeline" wide>
                    {m.permissionTimeline!.length - 1} change(s)
                    {modeSpend.length > 0 && <> · {modeSpend.map((x) => `${x.mode} ${fmtCost(x.cost)} (${x.turns} turns)`).join(", ")}</>}
                    {m.permissionTimeline!.length > 1 && (
                      <div className={s.modeLine}>
                        {m.permissionTimeline!.slice(0, 20).map((c) => `${c.ts.slice(11, 16)} ${c.mode}`).join(" → ")}
                        {m.permissionTimeline!.length > 20 ? " …" : ""}
                      </div>
                    )}
                  </Fact>
                )}
                {mcpCalls.length > 0 && (
                  <Fact label="MCP tool calls" wide>
                    <div className={s.chips}>
                      {mcpCalls.map(([tool, count]) => (
                        <span key={tool} className={s.mcp} title={tool}>
                          <span className={s.mcpCount}>{count}</span>
                          <span>{tool.replace(/^mcp__[^_]+__/, "").replace(/_/g, " ")}</span>
                          <span className={s.mcpServer}>{tool.match(/^mcp__([^_]+)__/)?.[1] ?? ""}</span>
                        </span>
                      ))}
                    </div>
                  </Fact>
                )}
                {m.mcpTools.length > 0 && mcpCalls.length === 0 && (
                  <Fact label="MCP tools (available)" wide>
                    <div className={s.chips}>{m.mcpTools.map((t) => <Badge key={t} mono>{t.replace("mcp__", "")}</Badge>)}</div>
                  </Fact>
                )}
                {m.compactEvents.length > 0 && (
                  <Fact label="Context compactions" wide>
                    <ul className={s.events}>
                      {m.compactEvents.map((ev, i) => (
                        <li key={i}><span className={s.mono}>{ev.timestamp.slice(11, 19)}</span> {ev.trigger} · {(ev.preTokens / 1000).toFixed(1)}K → {(ev.postTokens / 1000).toFixed(1)}K tokens · {(ev.durationMs / 1000).toFixed(1)}s</li>
                      ))}
                    </ul>
                  </Fact>
                )}
              </dl>
            </Card>
          </Grid>
        </div>
      )}

      {tab === "story" && (
        (m.timeline?.length ?? 0) > 0
          ? <SessionTimeline events={m.timeline ?? []} startTs={session.firstTimestamp} />
          : <Card><EmptyState title="No session story">This session has no recap, title, compaction or prompt events recorded.</EmptyState></Card>
      )}

      {tab === "turns" && (
        <Card
          title="Turns"
          subtitle={msgSearch || msgFilter !== "all" ? `${msgTotal} of ${(messages ?? []).length} messages` : `${(messages ?? []).length} messages`}
        >
          <div className={s.toolbar}>
            {(["all", "user", "assistant", "output", "system", "summary"] as const).map((f) => (
              <button key={f} type="button" aria-pressed={msgFilter === f} className={`${s.chipBtn} ${msgFilter === f ? s.chipOn : ""}`} onClick={() => { setMsgFilter(f); setMsgPage(1); }}>{f.charAt(0).toUpperCase() + f.slice(1)}</button>
            ))}
            <span className={s.sep}>Order</span>
            <button type="button" aria-pressed={msgOrder === "asc"} className={`${s.chipBtn} ${msgOrder === "asc" ? s.chipOn : ""}`} onClick={() => { setMsgOrder("asc"); setMsgPage(1); }}>Oldest first</button>
            <button type="button" aria-pressed={msgOrder === "desc"} className={`${s.chipBtn} ${msgOrder === "desc" ? s.chipOn : ""}`} onClick={() => { setMsgOrder("desc"); setMsgPage(1); }}>Newest first</button>
          </div>
          <input className={s.search} type="search" placeholder="Search turns…" aria-label="Search turns" value={msgSearch} onChange={(e) => { setMsgSearch(e.target.value); setMsgPage(1); }} />
          {messagesLoading
            ? <Skeleton lines={6} />
            : <>
                <MessageList messages={pagedMessages} turnByUuid={turnByUuid} promptStatsMap={promptStatsMap} />
                <Pagination page={msgPage} total={msgTotal} onChange={setMsgPage} />
              </>}
        </Card>
      )}

      {tab === "subagents" && (
        subagentIds.length === 0
          ? <Card><EmptyState title="No subagents">This session did not spawn any task agents.</EmptyState></Card>
          : <Card title={`Subagents (${subagentIds.length})`}>
              {subagentIds.map((agentId) => (
                <SubagentSection
                  key={agentId}
                  agentId={agentId}
                  info={session.subagents?.find((a) => a.agentId === agentId)}
                  turns={subagentTurns.filter((t) => t.agentId === agentId)}
                />
              ))}
            </Card>
      )}

      {tab === "files" && (
        <div className={s.panel}>
          {churnRows.length === 0 && artifacts.length === 0 && (
            <Card><EmptyState title="No file edits or artifacts">Nothing was edited or published in this session.</EmptyState></Card>
          )}
          {churnRows.length > 0 && (
            <Card title="Most-edited files" flush>
              <div className={s.pad}>
                <p className={s.desc}>
                  Successful edit calls per file, backup versions from file-history snapshots, and exact reverts (an edit undoing an earlier one).
                  Cost is the whole prompts that edited the file, so rows overlap. Thrash = a revert, or 5+ edits over 3+ prompts.
                </p>
                <DataTable
                  rows={churnRows} rowKey={(r) => r.path} caption="Most-edited files"
                  columns={[
                    { key: "file", header: "File", truncate: true, render: (r) => <span className={s.mono} title={r.path}>{r.path.length > 70 ? "…" + r.path.slice(-69) : r.path}{r.thrash && <> <Badge tone="warn">thrash</Badge></>}</span> },
                    { key: "edits", header: "Edits", numeric: true, render: (r) => r.edits },
                    { key: "prompts", header: "Prompts", numeric: true, render: (r) => r.prompts },
                    { key: "snap", header: "Snapshots", numeric: true, render: (r) => r.snapshots },
                    { key: "rev", header: "Reverts", numeric: true, render: (r) => r.reverts },
                    { key: "cost", header: "Prompt cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
                  ]}
                />
              </div>
            </Card>
          )}
          {artifacts.length > 0 && (
            <Card title="Artifacts" subtitle="Published pages/docs this session produced, with the cost of the prompts that touched each.">
              <DataTable
                rows={artifacts} rowKey={(a) => a.slug} caption="Artifacts"
                columns={[
                  { key: "a", header: "Artifact", render: (a) => safeHref(a.url) ? <a className={s.link} href={safeHref(a.url)} target="_blank" rel="noreferrer">{a.title ?? a.slug}</a> : (a.title ?? <span className={s.mono}>{a.slug}</span>) },
                  { key: "find", header: "Find", render: (a) => <Link className={s.link} href={`/artifacts?q=${encodeURIComponent(a.slug)}`}>Search →</Link> },
                  { key: "v", header: "Versions", numeric: true, render: (a) => a.versions },
                  { key: "act", header: "Actions", render: (a) => <span className={s.mono}>{Object.entries(a.actions).map(([k, v]) => `${k}:${v}`).join(" ")}</span> },
                  {
                    key: "cost", header: "Prompt cost", numeric: true, strong: true,
                    render: (a) => {
                      const ids = new Set(a.promptIds);
                      return fmtCost(session.turns.reduce((acc, t) => acc + (t.promptId && ids.has(t.promptId) ? t.cost.totalCost : 0), 0));
                    },
                  },
                ]}
              />
            </Card>
          )}
        </div>
      )}
    </>
  );
}

function Fact({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <div className={`${s.fact} ${wide ? s.wide : ""}`}><dt>{label}</dt><dd>{children}</dd></div>;
}

function SubagentSection({ agentId, info, turns }: { agentId: string; info?: SubagentInfo; turns: TurnRecord[] }) {
  const [showTurns, setShowTurns] = useState(false);
  const agentCost = turns.reduce((a, t) => a + t.cost.totalCost, 0);
  const agentTokens = turns.reduce((a, t) => ({
    input_tokens: a.input_tokens + t.usage.input_tokens,
    output_tokens: a.output_tokens + t.usage.output_tokens,
    cache_creation_input_tokens: a.cache_creation_input_tokens + t.usage.cache_creation_input_tokens,
    cache_read_input_tokens: a.cache_read_input_tokens + t.usage.cache_read_input_tokens,
  }), { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  const { page, setPage, paged, total, start } = usePagination(turns, 10);

  const cols: Column<TurnRecord>[] = [
    { key: "n", header: "#", numeric: true, render: (_t, i) => start + i + 1 },
    { key: "time", header: "Time", render: (t) => t.timestamp.slice(11, 19) },
    { key: "model", header: "Model", render: (t) => <span className={s.mono}>{t.model.replace("claude-", "")}</span> },
    { key: "in", header: "In", numeric: true, render: (t) => fmtTokens(t.usage.input_tokens) },
    { key: "out", header: "Out", numeric: true, render: (t) => fmtTokens(t.usage.output_tokens) },
    { key: "cost", header: "Cost", numeric: true, strong: true, render: (t) => fmtCost(t.cost.totalCost) },
  ];

  return (
    <div className={s.agent}>
      <div className={s.agentHead}>
        <span className={s.mono}>{agentId}</span>
        {info && <Badge>{info.agentType}</Badge>}
        {info?.requestedModel && <span>requested <span className={s.mono}>{info.requestedModel}</span>{info.modelMismatch ? " (mismatch)" : ""}</span>}
        {info?.description && <span>{info.description}</span>}
        <span>{turns.length} turns</span>
        <span className={s.agentCost}>{fmtCost(agentCost)}</span>
        <button type="button" className={s.btn} aria-expanded={showTurns} onClick={() => setShowTurns((v) => !v)}>{showTurns ? "Hide" : "Show"} turns</button>
      </div>
      <TokenBar usage={agentTokens} height={16} />
      {showTurns && (
        <div className={s.tableGap}>
          <DataTable columns={cols} rows={paged} rowKey={(t) => t.uuid} caption={`Turns of subagent ${agentId}`} />
          <Pagination page={page} total={total} pageSize={10} onChange={setPage} />
        </div>
      )}
    </div>
  );
}
