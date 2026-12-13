"use client";

import { Fragment, useState } from "react";
import { fmtCost } from "@/lib/api";
import type { RawMessage, TurnRecord, ToolUse } from "@/lib/types";
import { Badge } from "@/components/ui";
import s from "./MessageList.module.css";

export interface PromptStats {
  models: string[];
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  cacheHitPct: number;
  cost: number;
  turnCount: number;
}

const TRUNCATE_AT = 500;


export function MessageList({ messages, turnByUuid, promptStatsMap }: {
  messages: RawMessage[];
  turnByUuid: Map<string, TurnRecord>;
  promptStatsMap: Map<string, PromptStats>;
}) {
  if (messages.length === 0) return <p className={s.none}>No messages found.</p>;
  return (
    <div className={s.list}>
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
    <div className={s.chip}>
      <div className={s.chip}>
        {stats.models.map((m) => (
          <span key={m} className={s.chipModel}>{m.replace("claude-", "")}</span>
        ))}
      </div>
      <span aria-hidden="true">·</span>
      <span>↓ {fmtK(stats.input)}</span>
      <span>↑ {fmtK(stats.output)}</span>
      {stats.cacheRead > 0 && (
        <span className={s.chipCache}>
          {fmtK(stats.cacheRead)} cached ({stats.cacheHitPct.toFixed(0)}%)
        </span>
      )}
      {stats.cacheWrite > 0 && (
        <span className={s.chipWrite}>
          +{fmtK(stats.cacheWrite)} written
        </span>
      )}
      <span aria-hidden="true">·</span>
      {stats.turnCount > 1 && (
        <span>{stats.turnCount} API turns</span>
      )}
      <span className={s.chipCost}>{fmtCost(stats.cost)}</span>
    </div>
  );
}

function TruncatedPre({ text, className }: { text: string; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const truncated = !expanded && text.length > TRUNCATE_AT;
  return (
    <>
      <pre className={className}>{truncated ? text.slice(0, TRUNCATE_AT) + "…" : text}</pre>
      {truncated && <button className={s.expand} onClick={() => setExpanded(true)}>show more</button>}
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
    <div className={`${s.row} ${s.tool_output}`}>
      <div className={s.role}>
        output
        <div className={s.time}>{m.timestamp.slice(11, 19)}</div>
      </div>
      <div className={s.body}>
        <div className={s.toolHead}>
          <code>{m.toolName ?? "tool"}</code>
          <button className={s.expand} onClick={() => setExpanded((v) => !v)}>
            {expanded ? "collapse" : "expand"}
          </button>
        </div>
        <pre className={`${s.text} ${s.pre} ${expanded ? s.preOpen : ""}`}>
          {text}
        </pre>
        {turn && (
          <div className={s.chip}>
            <span className={s.chipModel}>{turn.model.replace("claude-", "")}</span>
            <span>↓ {fmtK(turn.usage.input_tokens)}</span>
            <span>↑ {fmtK(turn.usage.output_tokens)}</span>
            {turn.usage.cache_read_input_tokens > 0 && (
              <span className={s.chipCache}>{fmtK(turn.usage.cache_read_input_tokens)} cached</span>
            )}
            <span className={s.chipCost}>{fmtCost(turn.cost.totalCost)}</span>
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
        <div className={`${s.divider} ${isAuto ? s.compactAuto : s.compact}`}>
          
          <span>
            {isAuto ? "Context limit reached" : "Context compacted"}
            {meta && (
              <span>
                {" "}— {fmtK(meta.preTokens)} → {fmtK(meta.postTokens)} tokens
              </span>
            )}
          </span>
          <span className={s.divTime}>{m.timestamp.slice(11, 19)}</span>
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
        <div className={`${s.divider} ${s.apiError}`}>
          
          <span>{label}{retryInfo}</span>
          <span className={s.divTime}>{m.timestamp.slice(11, 19)}</span>
        </div>
      );
    }
    return (
      <div className={s.divider}>
        <span>{m.text}</span>
        <span className={s.divTime}>{m.timestamp.slice(11, 19)}</span>
      </div>
    );
  }

  if (m.subtype === "limit_reached") {
    return (
      <div className={s.limit}>
        
        <div className={s.limitBody}>
          <span className={s.limitTitle}>Usage limit reached</span>
          {m.text && <span className={s.limitDetail}>{m.text}</span>}
        </div>
        <span className={s.divTime}>{m.timestamp.slice(11, 19)}</span>
      </div>
    );
  }

  if (m.type === "tool_output") {
    return <ToolOutputRow message={m} turn={turn} />;
  }

  const hasStructured = m.command || m.hookResult || m.systemCaveat;

  return (
    <div className={`${s.row} ${s[m.type] ?? ""}`}>
      <div className={s.role}>
        {m.type === "summary" ? "summary" : m.type}
        <div className={s.time}>{m.timestamp.slice(11, 19)}</div>
      </div>
      <div className={s.body}>
        {m.text && <TruncatedPre text={m.text} className={s.text} />}
        {hasStructured && (
          <div className={s.structured}>
            {m.command && (
              <div>
                <span className={s.fieldLabel}>command</span>
                <TruncatedPre text={m.command} className={s.fieldPre} />
              </div>
            )}
            {m.hookResult && (
              <div>
                <span className={s.fieldLabel}>hook_result</span>
                <TruncatedPre text={m.hookResult} className={s.fieldPre} />
              </div>
            )}
            {m.systemCaveat && (
              <div className={s.caveat}>
                <span className={s.fieldLabel}>system_caveat</span>
                <TruncatedPre text={m.systemCaveat} className={s.fieldPre} />
              </div>
            )}
          </div>
        )}
        {m.toolUses.length > 0 && (
          <div className={s.tools}>
            {m.toolUses.map((tool: ToolUse, i) => (
              <Fragment key={i}>
                <Badge mono>{tool.name}</Badge>
                {tool.title && <span className={s.toolTitle}>{tool.title}</span>}
              </Fragment>
            ))}
          </div>
        )}
        {(m.type === "user" || m.type === "summary") && promptStats && (
          <PromptStatsChip stats={promptStats} />
        )}
        {m.type === "assistant" && turn && (
          <div className={s.chip}>
            <span className={s.chipModel}>{turn.model.replace("claude-", "")}</span>
            <span>↓ {fmtK(turn.usage.input_tokens)}</span>
            <span>↑ {fmtK(turn.usage.output_tokens)}</span>
            {turn.usage.cache_read_input_tokens > 0 && (
              <span className={s.chipCache}>{fmtK(turn.usage.cache_read_input_tokens)} cached</span>
            )}
            <span className={s.chipCost}>{fmtCost(turn.cost.totalCost)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
