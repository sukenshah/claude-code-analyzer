"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { safeHref } from "@/lib/url";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, fmtCost, fmtTokens } from "@/lib/api";
import type { SessionDetail, SubagentInfo, RawMessage, TurnRecord, ToolUse } from "@/lib/types";
import { TokenBar } from "./TokenBar";
import { Breadcrumb } from "./Breadcrumb";
import { SessionTimeline } from "./SessionTimeline";
import { usePagination, Pagination } from "./Pagination";

interface PromptStats {
  models: string[];
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  cacheHitPct: number;
  cost: number;
  turnCount: number;
}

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

export function SessionPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSubagents, setShowSubagents] = useState(false);
  const [messages, setMessages] = useState<RawMessage[] | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [msgFilter, setMsgFilter] = useState<"all" | "user" | "assistant" | "system" | "summary" | "output">("all");
  const [msgSearch, setMsgSearch] = useState("");
  const [msgOrder, setMsgOrder] = useState<"asc" | "desc">("asc");

  useEffect(() => {
    if (!id) return;
    api.session(id)
      .then(setSession)
      .catch((e) => setError(String(e)));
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
    return [m.text, m.command, m.hookResult, m.systemCaveat, m.toolName]
      .some((v) => v?.toLowerCase().includes(q));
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

  if (error) return <div className="error">{error}</div>;
  if (!session) return <div className="loading">Loading...</div>;

  const subagentTurns = session.turns.filter((t) => t.isSubagent);
  const subagentIds = [...new Set(subagentTurns.map((t) => t.agentId).filter(Boolean))] as string[];

  const totalCostBreakdown = {
    inputCost: session.turns.reduce((s, t) => s + t.cost.inputCost, 0),
    outputCost: session.turns.reduce((s, t) => s + t.cost.outputCost, 0),
    cacheWriteCost: session.turns.reduce((s, t) => s + t.cost.cacheWriteCost, 0),
    cacheReadCost: session.turns.reduce((s, t) => s + t.cost.cacheReadCost, 0),
  };

  // Claude Code's own cost report, reconciled server-side against the turns it covers.
  const rec = session.reconciliation ?? null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <Breadcrumb crumbs={[
            { label: "Dashboard", href: "/" },
            { label: session.projectName, href: `/project/${encodeURIComponent(session.projectKey)}` },
            { label: session.meta.aiTitle ?? session.sessionId.slice(0, 8) + "…" },
          ]} />
          <h1>{session.meta.aiTitle ?? "Session"}</h1>
          <code className="path">{session.sessionId}</code>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Project</div>
          <div className="stat-value small">
            <Link href={`/project/${encodeURIComponent(session.projectKey)}`} className="link">
              {session.projectName}
            </Link>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Date</div>
          <div className="stat-value small">{session.lastTimestamp.slice(0, 16).replace("T", " ")}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">API turns</div>
          <div className="stat-value">{topLevelTurns.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Subagents</div>
          <div className="stat-value">{subagentIds.length || "—"}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Cost</div>
          <div className="stat-value">{fmtCost(session.totalCost)}</div>
        </div>
        {rec && (
          <div className="stat-card" title="Claude Code's own cost for this session, compared with the turns each process reported before its last flush">
            <div className="stat-label">Claude Code reported</div>
            <div className="stat-value">{fmtCost(rec.reportedCost)}</div>
            <div className="stat-sub">
              {rec.deltaPct >= 0 ? "+" : ""}{rec.deltaPct.toFixed(1)}% drift
              {rec.unreportedTailCost > 0.005 ? ` · ${fmtCost(rec.unreportedTailCost)} not reported` : ""}
            </div>
          </div>
        )}
        {session.meta.limitHitCount > 0 && (
          <div className="stat-card stat-card-limit">
            <div className="stat-label">Limit Reached</div>
            <div className="stat-value stat-value-limit">{session.meta.limitHitCount}×</div>
          </div>
        )}
      </div>

      <section className="card">
        <h2>Token Breakdown</h2>
        <TokenBar usage={session.totals} costs={totalCostBreakdown} />
      </section>

      <section className="card">
        <h2>Session Info</h2>
        <div className="meta-grid">
          {session.meta.entrypoint && (
            <div className="meta-row">
              <span className="meta-label">Client</span>
              <span className="meta-value">{session.meta.entrypoint}</span>
            </div>
          )}
          {session.meta.gitBranch && (
            <div className="meta-row">
              <span className="meta-label">Git branch</span>
              <span className="meta-value mono">{session.meta.gitBranch}</span>
            </div>
          )}
          {session.meta.permissionMode && (
            <div className="meta-row">
              <span className="meta-label">Permission mode</span>
              <span className="meta-value">{session.meta.permissionMode}</span>
            </div>
          )}
          {(session.meta.permissionTimeline?.length ?? 0) > 0 && (
            <div className="meta-row">
              <span className="meta-label">Mode timeline</span>
              <span className="meta-value">
                {session.meta.permissionTimeline!.length - 1} change(s)
                {modeSpend.length > 0 && <> · {modeSpend.map((m) => `${m.mode} ${fmtCost(m.cost)} (${m.turns} turns)`).join(", ")}</>}
                {session.meta.permissionTimeline!.length > 1 && (
                  <div className="mono" style={{ fontSize: "0.85em" }}>
                    {session.meta.permissionTimeline!.slice(0, 20).map((c) => `${c.ts.slice(11, 16)} ${c.mode}`).join(" → ")}
                    {session.meta.permissionTimeline!.length > 20 ? " …" : ""}
                  </div>
                )}
              </span>
            </div>
          )}
          {(session.meta.backgroundTasks?.length ?? 0) > 0 && (
            <div className="meta-row">
              <span className="meta-label">Background tasks</span>
              <span className="meta-value">
                {session.meta.backgroundTasks!.length} · {session.meta.backgroundTasks!.filter((t) => t.status === "completed").length} completed
                · {session.meta.backgroundTasks!.filter((t) => ["failed", "killed", "error", "timeout"].includes(t.status)).length} failed
              </span>
            </div>
          )}
          {(session.meta.scheduledFires?.length ?? 0) > 0 && (
            <div className="meta-row">
              <span className="meta-label">Scheduled fires</span>
              <span className="meta-value">{session.meta.scheduledFires!.length}</span>
            </div>
          )}
          {(session.meta.apiErrorCount ?? 0) > 0 && (
            <div className="meta-row">
              <span className="meta-label">API errors</span>
              <span className="meta-value">{session.meta.apiErrorCount}</span>
            </div>
          )}
          {(session.meta.turnDurationsMs?.length ?? 0) > 0 && (
            <div className="meta-row">
              <span className="meta-label">Median turn duration</span>
              <span className="meta-value">{fmtDurMs(medianOf(session.meta.turnDurationsMs ?? []))}</span>
            </div>
          )}
          {session.meta.latency?.main && (session.meta.latency.main.thinkingMs > 0 || session.meta.latency.main.toolExecMs > 0 || session.meta.latency.subagent.toolExecMs > 0) && (
            <div className="meta-row">
              <span className="meta-label">Time</span>
              <span className="meta-value">
                thinking {fmtDurMs(session.meta.latency.main.thinkingMs)} · tool exec {fmtDurMs(session.meta.latency.main.toolExecWallMs)} wall
                {session.meta.latency.main.toolExecMs > session.meta.latency.main.toolExecWallMs ? ` (${fmtDurMs(session.meta.latency.main.toolExecMs)} summed)` : ""}
                {session.meta.latency.subagent.thinkingMs > 0 || session.meta.latency.subagent.toolExecMs > 0
                  ? ` · subagents (parallel): thinking ${fmtDurMs(session.meta.latency.subagent.thinkingMs)}, tool exec ${fmtDurMs(session.meta.latency.subagent.toolExecWallMs)}`
                  : ""}
              </span>
            </div>
          )}
          {session.meta.version && (
            <div className="meta-row">
              <span className="meta-label">Claude Code version</span>
              <span className="meta-value mono">{session.meta.version}</span>
            </div>
          )}
          {Object.keys(session.meta.mcpToolCalls ?? {}).length > 0 && (
            <div className="meta-row meta-row-wrap">
              <span className="meta-label">MCP tool calls</span>
              <div className="mcp-tool-freq">
                {Object.entries(session.meta.mcpToolCalls ?? {})
                  .sort((a, b) => b[1] - a[1])
                  .map(([tool, count]) => {
                    const label = tool.replace(/^mcp__[^_]+__/, "").replace(/_/g, " ");
                    const server = tool.match(/^mcp__([^_]+)__/)?.[1] ?? "";
                    return (
                      <div key={tool} className="mcp-tool-row" title={tool}>
                        <span className="mcp-tool-count">{count}</span>
                        <span className="mcp-tool-name">{label}</span>
                        {server && <span className="mcp-tool-server">{server}</span>}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
          {session.meta.mcpTools.length > 0 && Object.keys(session.meta.mcpToolCalls ?? {}).length === 0 && (
            <div className="meta-row meta-row-wrap">
              <span className="meta-label">MCP tools (available)</span>
              <div className="meta-tags">
                {session.meta.mcpTools.map((t) => (
                  <span key={t} className="badge">{t.replace("mcp__", "")}</span>
                ))}
              </div>
            </div>
          )}
          {session.meta.compactEvents.length > 0 && (
            <div className="meta-row meta-row-wrap">
              <span className="meta-label">Context compactions</span>
              <div className="compact-events">
                {session.meta.compactEvents.map((ev, i) => (
                  <div key={i} className="compact-event">
                    <span className="meta-value mono">{ev.timestamp.slice(11, 19)}</span>
                    <span className="compact-detail">{ev.trigger} · {(ev.preTokens / 1000).toFixed(1)}K → {(ev.postTokens / 1000).toFixed(1)}K tokens · {(ev.durationMs / 1000).toFixed(1)}s</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {churnRows.length > 0 && (
        <section className="card">
          <h2>Most-edited files</h2>
          <p className="section-desc">
            Successful edit calls per file, backup versions from file-history snapshots, and exact reverts (an edit undoing an earlier one).
            Cost is the whole prompts that edited the file, so rows overlap. Thrash = a revert, or 5+ edits over 3+ prompts.
          </p>
          <table className="table">
            <thead><tr><th>File</th><th>Edits</th><th>Prompts</th><th>Snapshots</th><th>Reverts</th><th>Prompt cost</th></tr></thead>
            <tbody>
              {churnRows.map((r) => (
                <tr key={r.path}>
                  <td className="mono" title={r.path}>{r.path.length > 70 ? "…" + r.path.slice(-69) : r.path}{r.thrash && <> <span className="badge">thrash</span></>}</td>
                  <td>{r.edits}</td><td>{r.prompts}</td><td>{r.snapshots}</td><td>{r.reverts}</td><td>{fmtCost(r.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {(session.meta.artifacts?.length ?? 0) > 0 && (
        <section className="card">
          <h2>Artifacts</h2>
          <p className="section-desc">Published pages/docs this session produced, with the cost of the prompts that touched each.</p>
          <table className="table">
            <thead><tr><th>Artifact</th><th>Versions</th><th>Actions</th><th>Prompt cost</th></tr></thead>
            <tbody>
              {session.meta.artifacts!.map((a) => {
                const ids = new Set(a.promptIds);
                const cost = session.turns.reduce((s, t) => s + (t.promptId && ids.has(t.promptId) ? t.cost.totalCost : 0), 0);
                return (
                  <tr key={a.slug}>
                    <td>{safeHref(a.url) ? <a href={safeHref(a.url)} target="_blank" rel="noreferrer">{a.title ?? a.slug}</a> : (a.title ?? <span className="mono">{a.slug}</span>)}</td>
                    <td>{a.versions}</td>
                    <td className="mono">{Object.entries(a.actions).map(([k, v]) => `${k}:${v}`).join(" ")}</td>
                    <td>{fmtCost(cost)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <SessionTimeline events={session.meta.timeline ?? []} startTs={session.firstTimestamp} />

      <section className="card">
        <div className="section-header">
          <h2>
            Timeline
            {msgSearch && <span className="search-count"> ({msgTotal} of {(messages ?? []).length})</span>}
          </h2>
          <div className="sort-buttons">
            Filter:
            {(["all", "user", "assistant", "output", "system", "summary"] as const).map((f) => (
              <button key={f} className={`btn-sort ${msgFilter === f ? "active" : ""}`} onClick={() => { setMsgFilter(f); setMsgPage(1); }}>{f.charAt(0).toUpperCase() + f.slice(1)}</button>
            ))}
            <span style={{ marginLeft: 8 }}>Order:</span>
            <button className={`btn-sort ${msgOrder === "asc" ? "active" : ""}`} onClick={() => { setMsgOrder("asc"); setMsgPage(1); }}>Oldest first</button>
            <button className={`btn-sort ${msgOrder === "desc" ? "active" : ""}`} onClick={() => { setMsgOrder("desc"); setMsgPage(1); }}>Newest first</button>
          </div>
        </div>
        <input
          className="search-input"
          type="search"
          placeholder="Search timeline…"
          value={msgSearch}
          onChange={(e) => { setMsgSearch(e.target.value); setMsgPage(1); }}
        />
        {messagesLoading
          ? <div className="loading" style={{ padding: "20px 0" }}>Loading…</div>
          : <>
              <MessageList messages={pagedMessages} turnByUuid={turnByUuid} promptStatsMap={promptStatsMap} />
              <Pagination page={msgPage} total={msgTotal} onChange={setMsgPage} />
            </>
        }
      </section>

      {subagentIds.length > 0 && (
        <section className="card">
          <div className="section-header">
            <h2>Subagents ({subagentIds.length})</h2>
            <button className="btn-secondary" onClick={() => setShowSubagents(!showSubagents)}>
              {showSubagents ? "Hide" : "Show"} turns
            </button>
          </div>
          {subagentIds.map((agentId) => (
            <SubagentSection
              key={agentId}
              agentId={agentId}
              info={session.subagents?.find((a) => a.agentId === agentId)}
              turns={subagentTurns.filter((t) => t.agentId === agentId)}
              showTurns={showSubagents}
            />
          ))}
        </section>
      )}
    </div>
  );
}

function SubagentSection({ agentId, info, turns, showTurns }: { agentId: string; info?: SubagentInfo; turns: TurnRecord[]; showTurns: boolean }) {
  const agentCost = turns.reduce((s, t) => s + t.cost.totalCost, 0);
  const agentTokens = turns.reduce((s, t) => ({
    input_tokens: s.input_tokens + t.usage.input_tokens,
    output_tokens: s.output_tokens + t.usage.output_tokens,
    cache_creation_input_tokens: s.cache_creation_input_tokens + t.usage.cache_creation_input_tokens,
    cache_read_input_tokens: s.cache_read_input_tokens + t.usage.cache_read_input_tokens,
  }), { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });

  const { page, setPage, paged, total } = usePagination(turns);

  return (
    <div className="subagent-section">
      <div className="subagent-header">
        <code>{agentId}</code>
        {info && (
          <span>
            <span className="badge">{info.agentType}</span>{" "}
            {info.requestedModel && <>requested <code>{info.requestedModel}</code>{info.modelMismatch ? " (mismatch)" : ""} · </>}
            {info.description ?? ""}
          </span>
        )}
        <span>{turns.length} turns · {fmtCost(agentCost)}</span>
      </div>
      <TokenBar usage={agentTokens} height={16} />
      {showTurns && (
        <>
          <table className="table table-sm" style={{ marginTop: 10 }}>
            <thead>
              <tr><th>#</th><th>Time</th><th>Model</th><th>In</th><th>Out</th><th>Cost</th></tr>
            </thead>
            <tbody>
              {paged.map((t, i) => (
                <tr key={t.uuid}>
                  <td>{(page - 1) * 10 + i + 1}</td>
                  <td>{t.timestamp.slice(11, 19)}</td>
                  <td><code>{t.model.replace("claude-", "")}</code></td>
                  <td>{fmtTokens(t.usage.input_tokens)}</td>
                  <td>{fmtTokens(t.usage.output_tokens)}</td>
                  <td>{fmtCost(t.cost.totalCost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} total={total} onChange={setPage} />
        </>
      )}
    </div>
  );
}

const TRUNCATE_AT = 500;

function medianOf(xs: number[]): number {
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
}
function fmtDurMs(ms: number): string {
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)} min`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function MessageList({ messages, turnByUuid, promptStatsMap }: {
  messages: RawMessage[];
  turnByUuid: Map<string, TurnRecord>;
  promptStatsMap: Map<string, PromptStats>;
}) {
  if (messages.length === 0) return <p style={{ color: "var(--text2)", fontSize: 13 }}>No messages found.</p>;
  return (
    <div className="msg-list">
      {messages.map((m) => {
        const turn = m.type === "tool_output"
          ? turnByUuid.get(m.parentAssistantUuid ?? "")
          : turnByUuid.get(m.uuid);
        const promptStats = (m.type === "user" || m.type === "summary")
          ? promptStatsMap.get(m.uuid)
          : undefined;
        return <MessageRow key={m.uuid} message={m} turn={turn} promptStats={promptStats} />;
      })}
    </div>
  );
}

function PromptStatsChip({ stats }: { stats: PromptStats }) {
  return (
    <div className="msg-prompt-stats">
      <div className="msg-prompt-models">
        {stats.models.map((m) => (
          <span key={m} className="msg-prompt-model">{m.replace("claude-", "")}</span>
        ))}
      </div>
      <span className="msg-prompt-divider" />
      <span className="msg-prompt-stat">↓ {fmtK(stats.input)}</span>
      <span className="msg-prompt-stat">↑ {fmtK(stats.output)}</span>
      {stats.cacheRead > 0 && (
        <span className="msg-prompt-stat msg-prompt-cache">
          ⚡ {fmtK(stats.cacheRead)} cached ({stats.cacheHitPct.toFixed(0)}%)
        </span>
      )}
      {stats.cacheWrite > 0 && (
        <span className="msg-prompt-stat msg-prompt-cache-write">
          +{fmtK(stats.cacheWrite)} written
        </span>
      )}
      <span className="msg-prompt-divider" />
      {stats.turnCount > 1 && (
        <span className="msg-prompt-turns">{stats.turnCount} API turns</span>
      )}
      <span className="msg-prompt-cost">{fmtCost(stats.cost)}</span>
    </div>
  );
}

function TruncatedPre({ text, className }: { text: string; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const truncated = !expanded && text.length > TRUNCATE_AT;
  return (
    <>
      <pre className={className}>{truncated ? text.slice(0, TRUNCATE_AT) + "…" : text}</pre>
      {truncated && <button className="msg-expand" onClick={() => setExpanded(true)}>show more</button>}
    </>
  );
}

function fmtK(n: number) {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
}

function ToolOutputRow({ message: m, turn }: { message: RawMessage; turn?: TurnRecord }) {
  const [expanded, setExpanded] = useState(false);
  const text = m.text ?? "";

  return (
    <div className="msg-row msg-row-tool-output">
      <div className="msg-role">
        output
        <div className="msg-time">{m.timestamp.slice(11, 19)}</div>
      </div>
      <div className="msg-body">
        <div className="msg-tool-output-header">
          <code className="msg-tool-output-name">{m.toolName ?? "tool"}</code>
          <button className="msg-expand" onClick={() => setExpanded((v) => !v)}>
            {expanded ? "collapse" : "expand"}
          </button>
        </div>
        <pre className={`msg-text msg-tool-output-pre ${expanded ? "msg-tool-output-expanded" : "msg-tool-output-collapsed"}`}>
          {text}
        </pre>
        {turn && (
          <div className="msg-turn-chip">
            <span className="msg-turn-model">{turn.model.replace("claude-", "")}</span>
            <span className="msg-turn-stat">↓ {fmtK(turn.usage.input_tokens)}</span>
            <span className="msg-turn-stat">↑ {fmtK(turn.usage.output_tokens)}</span>
            {turn.usage.cache_read_input_tokens > 0 && (
              <span className="msg-turn-stat msg-turn-cache">⚡ {fmtK(turn.usage.cache_read_input_tokens)} cached</span>
            )}
            <span className="msg-turn-cost">{fmtCost(turn.cost.totalCost)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function MessageRow({ message: m, turn, promptStats }: { message: RawMessage; turn?: TurnRecord; promptStats?: PromptStats }) {
  if (m.type === "system") {
    if (m.subtype === "compact") {
      const meta = m.compactMeta;
      const isAuto = meta?.trigger === "auto";
      return (
        <div className={`msg-divider msg-divider-compact ${isAuto ? "msg-divider-compact-auto" : ""}`}>
          <span className="msg-divider-icon">{isAuto ? "⚡" : "📦"}</span>
          <span>
            {isAuto ? "Context limit reached" : "Context compacted"}
            {meta && (
              <span className="msg-divider-detail">
                {" "}— {fmtK(meta.preTokens)} → {fmtK(meta.postTokens)} tokens
              </span>
            )}
          </span>
          <span className="msg-divider-time">{m.timestamp.slice(11, 19)}</span>
        </div>
      );
    }
    if (m.subtype === "api_error") {
      const err = m.apiError;
      const label = err?.status === 429 ? "Rate limit hit"
        : err?.status === 529 ? "API overloaded"
        : err?.code === "ECONNRESET" ? "Connection reset"
        : "API error";
      const retryInfo = err?.retryAttempt != null
        ? ` (retry ${err.retryAttempt}/${err.maxRetries ?? "?"})`
        : "";
      return (
        <div className="msg-divider msg-divider-api-error">
          <span className="msg-divider-icon">⚠</span>
          <span>{label}{retryInfo}</span>
          <span className="msg-divider-time">{m.timestamp.slice(11, 19)}</span>
        </div>
      );
    }
    return (
      <div className="msg-divider">
        <span>{m.text}</span>
        <span className="msg-divider-time">{m.timestamp.slice(11, 19)}</span>
      </div>
    );
  }

  if (m.subtype === "limit_reached") {
    return (
      <div className="msg-limit-reached">
        <span className="msg-limit-icon">🚫</span>
        <div className="msg-limit-body">
          <span className="msg-limit-title">Usage limit reached</span>
          {m.text && <span className="msg-limit-detail">{m.text}</span>}
        </div>
        <span className="msg-divider-time">{m.timestamp.slice(11, 19)}</span>
      </div>
    );
  }

  if (m.type === "tool_output") {
    return <ToolOutputRow message={m} turn={turn} />;
  }

  const hasStructured = m.command || m.hookResult || m.systemCaveat;

  return (
    <div className={`msg-row msg-row-${m.type}`}>
      <div className="msg-role">
        {m.type === "summary" ? "summary" : m.type}
        <div className="msg-time">{m.timestamp.slice(11, 19)}</div>
      </div>
      <div className="msg-body">
        {m.text && <TruncatedPre text={m.text} className="msg-text" />}
        {hasStructured && (
          <div className="msg-structured">
            {m.command && (
              <div className="msg-field">
                <span className="msg-field-label">command</span>
                <TruncatedPre text={m.command} className="msg-field-pre" />
              </div>
            )}
            {m.hookResult && (
              <div className="msg-field">
                <span className="msg-field-label">hook_result</span>
                <TruncatedPre text={m.hookResult} className="msg-field-pre" />
              </div>
            )}
            {m.systemCaveat && (
              <div className="msg-field msg-field-caveat">
                <span className="msg-field-label">system_caveat</span>
                <TruncatedPre text={m.systemCaveat} className="msg-field-pre" />
              </div>
            )}
          </div>
        )}
        {m.toolUses.length > 0 && (
          <div className="msg-tools">
            {m.toolUses.map((tool: ToolUse, i) => (
              <Fragment key={i}>
                <span className="badge msg-tool-badge">
                  <span className="msg-tool-name">{tool.name}</span>
                </span>
                {tool.title && <span className="msg-text">{tool.title}</span>}
              </Fragment>
            ))}
          </div>
        )}
        {(m.type === "user" || m.type === "summary") && promptStats && (
          <PromptStatsChip stats={promptStats} />
        )}
        {m.type === "assistant" && turn && (
          <div className="msg-turn-chip">
            <span className="msg-turn-model">{turn.model.replace("claude-", "")}</span>
            <span className="msg-turn-stat">↓ {fmtK(turn.usage.input_tokens)}</span>
            <span className="msg-turn-stat">↑ {fmtK(turn.usage.output_tokens)}</span>
            {turn.usage.cache_read_input_tokens > 0 && (
              <span className="msg-turn-stat msg-turn-cache">⚡ {fmtK(turn.usage.cache_read_input_tokens)} cached</span>
            )}
            <span className="msg-turn-cost">{fmtCost(turn.cost.totalCost)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
