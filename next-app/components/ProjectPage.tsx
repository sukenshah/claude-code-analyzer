"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, fmtCost, fmtTokens } from "@/lib/api";
import type { ProjectDetail, ClaudeMdFile, SessionSummary, ProjectMemory, ProjectInstructionLoads } from "@/lib/types";
import { PageHeader, SearchInput, Tabs, useActiveTab, KpiRow, KpiCard, Card, DataTable, ShareBar, Badge, EmptyState, Skeleton, type TabDef, type Column } from "@/components/ui";
import { TokenBar } from "./TokenBar";
import { usePagination, Pagination } from "./Pagination";
import { MemoryExplorer } from "./MemoryExplorer";
import { InstructionLoadsTable } from "./InstructionLoadsTable";
import s from "./ProjectPage.module.css";

export function ProjectPage() {
  const params = useParams<{ key: string }>();
  const key = params?.key;
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [memory, setMemory] = useState<ProjectMemory | null>(null);
  const [loads, setLoads] = useState<ProjectInstructionLoads | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<"date" | "cost" | "tokens">("date");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!key) return;
    api.project(decodeURIComponent(key))
      .then(setProject)
      .catch((e) => setError(String(e)));
    api.projectMemory(decodeURIComponent(key))
      .then(setMemory)
      .catch(() => { /* memory is optional */ });
    api.instructionLoads()
      .then((r) => setLoads(r.projects.find((p) => p.projectKey === decodeURIComponent(key)) ?? null))
      .catch(() => { /* actual loads are optional */ });
  }, [key]);

  const sessions = project
    ? [...project.sessions]
        .filter((x) => {
          if (!search) return true;
          return (x.meta.aiTitle ?? x.sessionId).toLowerCase().includes(search.toLowerCase());
        })
        .sort((a, b) => {
          if (sort === "cost") return b.totalCost - a.totalCost;
          if (sort === "tokens") return (b.totals.input_tokens + b.totals.output_tokens) - (a.totals.input_tokens + a.totals.output_tokens);
          return b.lastTimestamp.localeCompare(a.lastTimestamp);
        })
    : [];

  const { page, setPage, paged, total } = usePagination(sessions);

  const hasInstr = !!project && (project.claudeMd.files.length > 0 || !!loads?.hasLogs || !!memory?.exists);
  const tabs: TabDef[] = [
    { id: "sessions", label: "Sessions", count: project?.sessionCount },
    { id: "instructions", label: "Instructions & memory" },
  ];
  const tab = useActiveTab(tabs);

  if (error) return <><PageHeader title="Project" range={false} projectFilter={false} refresh={false} /><EmptyState error title="Could not load project">{error}</EmptyState></>;
  if (!project) return (
    <>
      <PageHeader title="Project" range={false} projectFilter={false} refresh={false} />
      <KpiRow>{[0, 1, 2, 3].map((i) => <KpiCard key={i} label="Loading" value={<Skeleton width={90} height={30} />} />)}</KpiRow>
    </>
  );

  const columns: Column<SessionSummary>[] = [
    {
      key: "session", header: "Session",
      render: (x) => (
        <>
          <Link href={`/session/${encodeURIComponent(x.sessionId)}`} className={s.link}>{x.meta.aiTitle ?? x.sessionId.slice(0, 8) + "…"}</Link>
          <div className={s.badges}>
            {x.meta.entrypoint && <Badge>{x.meta.entrypoint.replace("claude-", "")}</Badge>}
            {x.meta.gitBranch && x.meta.gitBranch !== "HEAD" && <Badge mono>{x.meta.gitBranch}</Badge>}
            {x.meta.compactEvents.length > 0 && <Badge tone="warn">{x.meta.compactEvents.length} compact</Badge>}
            {x.meta.limitHitCount > 0 && <Badge tone="bad">{x.meta.limitHitCount}x limit</Badge>}
          </div>
        </>
      ),
    },
    { key: "date", header: "Date", render: (x) => x.lastTimestamp.slice(0, 16).replace("T", " ") },
    { key: "turns", header: "API turns", numeric: true, render: (x) => x.turnCount },
    { key: "in", header: "Input", numeric: true, render: (x) => fmtTokens(x.totals.input_tokens) },
    { key: "out", header: "Output", numeric: true, render: (x) => fmtTokens(x.totals.output_tokens) },
    { key: "cr", header: "Cache read", numeric: true, render: (x) => fmtTokens(x.totals.cache_read_input_tokens) },
    { key: "sub", header: "Subagents", numeric: true, render: (x) => (x.hasSubagents ? x.subagentCount : "-") },
    { key: "cost", header: "Cost", numeric: true, strong: true, render: (x) => fmtCost(x.totalCost) },
  ];

  const mdCols: Column<ClaudeMdFile>[] = [
    { key: "f", header: "File", render: (f) => <span className={s.mono}>{f.relativePath}</span> },
    { key: "sz", header: "Size", numeric: true, render: (f) => `${(f.sizeBytes / 1024).toFixed(1)} KB` },
    { key: "tok", header: "Est. tokens", numeric: true, render: (f) => fmtTokens(f.estimatedTokens) },
    { key: "c", header: "Cost / session", numeric: true, strong: true, render: (f) => fmtCost(f.perSessionCostUsd) },
  ];

  return (
    <>
      <PageHeader
        title={project.projectName}
        subtitle={<span className={s.sub}><code>{project.projectPath}</code></span>}
        range={false} projectFilter={false} refresh={false}
      />
      <KpiRow>
        <KpiCard label="Total cost" value={fmtCost(project.totalCost)} sub="all time" />
        <KpiCard label="Sessions" value={String(project.sessionCount)} />
        <KpiCard label="Input tokens" value={fmtTokens(project.totals.input_tokens)} sub={`${fmtTokens(project.totals.cache_read_input_tokens)} cache read`} />
        <KpiCard label="Output tokens" value={fmtTokens(project.totals.output_tokens)} />
        {project.limitHitCount > 0 && <KpiCard label="Limit hits" value={`${project.limitHitCount}x`} tone="bad" />}
      </KpiRow>
      <Card title="Token breakdown"><TokenBar usage={project.totals} /></Card>
      <Tabs tabs={tabs} aria-label="Project sections" />

      {tab === "sessions" && (
        <Card
          flush
          title={search ? `Sessions (${total} of ${project.sessionCount})` : `Sessions (${project.sessionCount})`}
        >
          <div className={s.pad}>
            <div className={s.toolbar}>
              <span className={s.sep}>Sort</span>
              {(["date", "cost", "tokens"] as const).map((k) => (
                <button key={k} type="button" aria-pressed={sort === k} className={`${s.chip} ${sort === k ? s.chipOn : ""}`} onClick={() => setSort(k)}>{k.charAt(0).toUpperCase() + k.slice(1)}</button>
              ))}
              <SearchInput className={s.search} placeholder="Search sessions…" aria-label="Search sessions" value={search} onChange={setSearch} />
            </div>
            <DataTable columns={columns} rows={paged} rowKey={(x) => x.sessionId} caption="Sessions" empty={<EmptyState compact title="No sessions match">Try a different search.</EmptyState>} />
            <Pagination page={page} total={total} onChange={setPage} />
          </div>
        </Card>
      )}

      {tab === "instructions" && (
        <div className={s.panel}>
          {!hasInstr && <Card><EmptyState title="No instruction files or memory">This project has no CLAUDE.md files, logged instruction loads or auto-memory.</EmptyState></Card>}
          {(project.claudeMd.files.length > 0 || loads?.hasLogs) && (
            <Card title="CLAUDE.md context overhead" subtitle="Loaded into every session's context.">
              {project.claudeMd.files.length > 0 && (
                <>
                  <p className={s.note}>Estimated tokens and per-session cost use the Sonnet 4.6 input rate ($3/M tokens).</p>
                  <DataTable columns={mdCols} rows={project.claudeMd.files} rowKey={(f) => f.filePath} caption="CLAUDE.md files" />
                  {project.claudeMd.files.length > 1 && (
                    <p className={s.note}>Total: {fmtTokens(project.claudeMd.totalEstimatedTokens)} tokens, {fmtCost(project.claudeMd.totalPerSessionCostUsd)} per session.</p>
                  )}
                  <p className={s.note}>
                    Across {project.sessionCount} sessions: ~{fmtCost(project.claudeMd.totalPerSessionCostUsd * project.sessionCount)} cumulative context overhead
                    ({((project.claudeMd.totalPerSessionCostUsd * project.sessionCount / (project.totalCost || 1)) * 100).toFixed(1)}% of total project cost)
                  </p>
                </>
              )}
              {loads && (
                <>
                  <h3 className={s.h3}>Actual loads</h3>
                  <InstructionLoadsTable data={loads} />
                </>
              )}
            </Card>
          )}
          {memory?.exists && <Card title="Auto memory"><MemoryExplorer memory={memory} /></Card>}
          <McpToolSection sessions={project.sessions} />
        </div>
      )}
    </>
  );
}

function McpToolSection({ sessions }: { sessions: SessionSummary[] }) {
  const totals: Record<string, number> = {};
  for (const x of sessions) {
    for (const [tool, count] of Object.entries(x.meta.mcpToolCalls ?? {})) totals[tool] = (totals[tool] ?? 0) + count;
  }
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  if (rows.length === 0) return null;
  return (
    <Card title="MCP tool usage" subtitle="Call frequency across all sessions. External MCP calls add latency and may carry provider API costs.">
      <ShareBar
        rows={rows.slice(0, 15).map(([tool, count]) => ({
          key: tool,
          label: `${tool.replace(/^mcp__[^_]+__/, "").replace(/_/g, " ")} · ${tool.match(/^mcp__([^_]+)__/)?.[1] ?? ""}`,
          value: count,
        }))}
        total={rows.reduce((a, [, c]) => a + c, 0)}
        format={(n) => `${n} calls`}
      />
    </Card>
  );
}
