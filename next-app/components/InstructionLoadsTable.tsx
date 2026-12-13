"use client";

import { fmtTokens } from "@/lib/api";
import type { ProjectInstructionLoads } from "@/lib/types";

/** Actual instruction/memory files Claude Code loaded (from logs) with estimate-vs-actual. */
export function InstructionLoadsTable({ data }: { data: ProjectInstructionLoads }) {
  if (!data.hasLogs) {
    return (
      <p className="claude-md-note">
        No instruction loads were logged for this project; the disk estimate above is used instead.
      </p>
    );
  }
  const d = data.deltaTokens ?? 0;
  return (
    <>
      <p className="claude-md-note">
        Actual loads from the session logs ({data.sessionsWithLoads} of {data.totalSessions} sessions):{" "}
        <strong>{fmtTokens(data.avgSessionTokens)}</strong> tokens/session in total, of which CLAUDE.md files{" "}
        <strong>{fmtTokens(data.avgSessionClaudeMdTokens)}</strong> vs disk estimate{" "}
        <strong>{fmtTokens(data.estimatedTokens)}</strong>
        {data.deltaTokens !== null && (
          <> ({d >= 0 ? "+" : "-"}{fmtTokens(Math.abs(d))}{data.deltaPct !== null ? `, ${data.deltaPct >= 0 ? "+" : ""}${data.deltaPct.toFixed(0)}%` : ""})</>
        )}
        . Tokens are estimated from the injected character count.
        {data.avgSessionReinjectedTokens > 0 && (
          <> Reloads on compaction/resume add a further <strong>{fmtTokens(data.avgSessionReinjectedTokens)}</strong> tokens/session (CLAUDE.md {fmtTokens(data.avgSessionClaudeMdReinjectedTokens)}), not counted above.</>
        )}
      </p>
      <table className="table" style={{ marginTop: 12 }}>
        <thead>
          <tr>
            <th>File</th>
            <th>Scope</th>
            <th>Sessions</th>
            <th>Avg Tokens</th>
            <th>Nested Loads</th>
          </tr>
        </thead>
        <tbody>
          {data.files.slice(0, 25).map((f) => (
            <tr key={f.path}>
              <td>
                <code>{f.basename}</code>
                <span className="model-token-sub"> {f.relDir}</span>
              </td>
              <td>{f.scope}</td>
              <td>{f.sessions}/{data.totalSessions}</td>
              <td>{fmtTokens(f.avgTokens)}</td>
              <td>{f.nestedLoads > 0 ? f.nestedLoads : <span className="model-token-sub">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
