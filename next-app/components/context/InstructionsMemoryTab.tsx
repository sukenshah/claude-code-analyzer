"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, fmtTokens } from "@/lib/api";
import type { InstructionLoadAnalytics, ProjectInstructionLoads, ProjectMemory } from "@/lib/types";
import { Card, DataTable, EmptyState, Grid, KpiCard, KpiRow, ShareBar, Skeleton, type Column } from "@/components/ui";
import { useApi, useRefreshKey } from "@/hooks/useRefresh";
import { useFilters } from "@/hooks/useFilters";
import { useProjects } from "@/hooks/useProjects";
import { Loadable } from "../insights/Loadable";
import { kv, ks } from "../insights/kpi";
import { InstructionLoadsTable } from "../InstructionLoadsTable";
import { MemoryExplorer } from "../MemoryExplorer";
import s from "./InstructionsMemoryTab.module.css";

const bars = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: k, value: n }));

/** /context, Instructions & memory tab: logged instruction loads (all projects) and auto-memory for one chosen project. */
export function InstructionsMemoryTab() {
  const f = useFilters();
  const refreshKey = useRefreshKey();
  const loads = useApi<InstructionLoadAnalytics>("/api/instruction-loads");
  const projects = useProjects();
  const [chosen, setChosen] = useState<string | null>(null);
  const [memory, setMemory] = useState<ProjectMemory | null>(null);
  const [memError, setMemError] = useState<string | null>(null);

  const withLogs = useMemo(() => (loads.data?.projects ?? []).filter((p) => p.hasLogs).sort((a, b) => b.avgSessionTokens - a.avgSessionTokens), [loads.data]);
  const key = chosen ?? f.project ?? projects?.[0]?.projectKey ?? withLogs[0]?.projectKey ?? null;
  const selectedLoads = loads.data?.projects.find((p) => p.projectKey === key) ?? null;

  useEffect(() => {
    if (!key) return;
    let alive = true;
    setMemory(null);
    setMemError(null);
    api.projectMemory(key).then((m) => { if (alive) setMemory(m); }).catch((e) => { if (alive) setMemError(String(e)); });
    return () => { alive = false; };
  }, [key, refreshKey]);

  const t = loads.data?.totals;
  const avg = withLogs.length > 0 && t && t.sessionsWithLoads > 0
    ? withLogs.reduce((a, p) => a + p.avgSessionTokens * p.sessionsWithLoads, 0) / t.sessionsWithLoads
    : null;

  const cols: Column<ProjectInstructionLoads>[] = [
    { key: "p", header: "Project", truncate: true, render: (r) => <button type="button" className={s.rowBtn} onClick={() => setChosen(r.projectKey)}>{r.projectName}</button> },
    { key: "s", header: "Sessions logged", numeric: true, render: (r) => `${r.sessionsWithLoads}/${r.totalSessions}` },
    { key: "a", header: "Loaded / session", numeric: true, strong: true, render: (r) => fmtTokens(r.avgSessionTokens) },
    { key: "m", header: "CLAUDE.md", numeric: true, render: (r) => fmtTokens(r.avgSessionClaudeMdTokens) },
    { key: "r", header: "Re-injected", numeric: true, render: (r) => (r.avgSessionReinjectedTokens > 0 ? fmtTokens(r.avgSessionReinjectedTokens) : "n/a") },
    { key: "e", header: "Disk estimate", numeric: true, render: (r) => (r.estimatedTokens > 0 ? fmtTokens(r.estimatedTokens) : "n/a") },
  ];

  return (
    <>
      <KpiRow>
        <KpiCard label="Sessions with logged loads" value={kv(t, (d) => d.sessionsWithLoads.toLocaleString(), loads.error)} sub={ks(t, (d) => `of ${d.totalSessions.toLocaleString()} sessions`)} />
        <KpiCard label="Loaded per session" value={kv(loads.data, () => (avg !== null ? `~${fmtTokens(avg)}` : "n/a"), loads.error)} sub="tokens, all instruction and memory files" />
        <KpiCard label="Projects with logs" value={kv(loads.data, () => withLogs.length.toLocaleString(), loads.error)} sub={ks(loads.data, (d) => `of ${d.projects.length} projects`)} />
        <KpiCard label="Memory (selected project)" value={memory ? (memory.exists ? memory.memories.length.toLocaleString() : "0") : memError ? "n/a" : <Skeleton width={60} height={30} />} sub={memory?.exists ? `~${fmtTokens(memory.totalTokens)} tokens · ${memory.issues.deadLinks.length + memory.issues.orphans.length} link issues` : "no auto-memory"} />
      </KpiRow>

      <div className={s.stack}>
        <Grid>
          <Card span={4} title="By kind"><Loadable data={t} error={loads.error} isEmpty={(d) => Object.keys(d.byKind).length === 0} emptyTitle="No loads logged">{(d) => <ShareBar aria-label="Loads by kind" rows={bars(d.byKind)} />}</Loadable></Card>
          <Card span={4} title="By scope"><Loadable data={t} error={loads.error} isEmpty={(d) => Object.keys(d.byScope).length === 0} emptyTitle="No loads logged">{(d) => <ShareBar aria-label="Loads by scope" rows={bars(d.byScope)} />}</Loadable></Card>
          <Card span={4} title="By trigger"><Loadable data={t} error={loads.error} isEmpty={(d) => Object.keys(d.byTrigger).length === 0} emptyTitle="No loads logged">{(d) => <ShareBar aria-label="Loads by trigger" rows={bars(d.byTrigger)} />}</Loadable></Card>
        </Grid>

        <Card title="Projects" subtitle="Average instruction tokens Claude Code loaded per session (from logs). Click a project for its files and memory.">
          <Loadable data={loads.data} error={loads.error} isEmpty={() => withLogs.length === 0} emptyTitle="No instruction loads logged" emptyHint="Claude Code has not logged instruction loads for any project.">
            {() => <DataTable caption="Instruction loads by project" columns={cols} rows={withLogs} rowKey={(r) => r.projectKey} />}
          </Loadable>
        </Card>

        <Card
          title="Project detail"
          subtitle="Instruction files and auto-memory for one project"
          meta={projects && projects.length > 0 && (
            <select className={s.select} aria-label="Project" value={key ?? ""} onChange={(e) => setChosen(e.target.value)}>
              {projects.map((p) => <option key={p.projectKey} value={p.projectKey}>{p.projectName}</option>)}
            </select>
          )}
        >
          {!key ? <EmptyState compact title="No project selected">No projects found.</EmptyState> : (
            <div className={s.stack}>
              {selectedLoads ? <InstructionLoadsTable data={selectedLoads} /> : <Skeleton lines={3} height={18} />}
              {memError && <EmptyState compact error title="Could not load memory">{memError}</EmptyState>}
              {!memError && !memory && <Skeleton lines={3} height={18} />}
              {memory && !memory.exists && <EmptyState compact title="No auto-memory">This project has no memory files. <Link className={s.link} href={`/project/${encodeURIComponent(key)}?tab=instructions`}>Open project</Link></EmptyState>}
              {memory?.exists && <MemoryExplorer memory={memory} />}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
