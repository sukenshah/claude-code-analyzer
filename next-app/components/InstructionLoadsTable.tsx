"use client";

import { fmtTokens } from "@/lib/api";
import type { ProjectInstructionLoads, InstructionFileRow } from "@/lib/types";
import { DataTable, type Column } from "@/components/ui";
import s from "./InstructionLoadsTable.module.css";

type FileRow = InstructionFileRow;

/** Actual instruction/memory files Claude Code loaded (from logs) with estimate-vs-actual. */
export function InstructionLoadsTable({ data }: { data: ProjectInstructionLoads }) {
  if (!data.hasLogs) {
    return <p className={s.note}>No instruction loads were logged for this project; the disk estimate is used instead.</p>;
  }
  const d = data.deltaTokens ?? 0;
  const cols: Column<FileRow>[] = [
    { key: "file", header: "File", render: (f) => <><span className={s.mono}>{f.basename}</span><span className={s.sub}>{f.relDir}</span></> },
    { key: "scope", header: "Scope", render: (f) => f.scope },
    { key: "sessions", header: "Sessions", numeric: true, render: (f) => `${f.sessions}/${data.totalSessions}` },
    { key: "avg", header: "Avg tokens", numeric: true, render: (f) => fmtTokens(f.avgTokens) },
    { key: "nested", header: "Nested loads", numeric: true, render: (f) => (f.nestedLoads > 0 ? f.nestedLoads : "-") },
  ];
  return (
    <>
      <p className={s.note}>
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
      <DataTable columns={cols} rows={data.files.slice(0, 25)} rowKey={(f) => f.path} caption="Instruction files loaded" />
    </>
  );
}
