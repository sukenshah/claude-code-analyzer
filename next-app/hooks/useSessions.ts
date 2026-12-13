"use client";

import { useEffect, useMemo, useState } from "react";
import type { ProjectDetail, SessionSummary } from "@/lib/types";
import { useProjects } from "./useProjects";

/**
 * Every session across all projects (one /api/projects/<key> call per project), newest activity first.
 * Optional days/project filters mirror the analyzer's clipSessions: a session is in range when it has activity
 * inside the window, and only the in-window usage (cost, tokens, prompts, compactions) is counted; the project
 * filter is an exact project key.
 */
export function useAllSessions(filters: { days?: number | null; project?: string | null } = {}): { sessions: SessionSummary[] | null; error: string | null } {
  const projects = useProjects();
  const [all, setAll] = useState<SessionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projects) return;
    let alive = true;
    Promise.all(projects.map((p) => fetch(`/api/projects/${encodeURIComponent(p.projectKey)}`).then((r) => (r.ok ? (r.json() as Promise<ProjectDetail>) : null))))
      .then((details) => {
        if (!alive) return;
        const list = details.flatMap((d) => d?.sessions ?? []);
        list.sort((a, b) => b.lastTimestamp.localeCompare(a.lastTimestamp));
        setAll(list);
      })
      .catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [projects]);

  const { days, project } = filters;
  const sessions = useMemo(() => {
    if (!all) return null;
    const cutoff = days ? new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10) : null;
    const out: SessionSummary[] = [];
    for (const s of all) {
      if (project && s.projectKey !== project) continue;
      if (!cutoff) { out.push(s); continue; }
      if (s.lastTimestamp.slice(0, 10) < cutoff) continue;
      const c = clipToWindow(s, cutoff);
      if (c) out.push(c);
    }
    return out;
  }, [all, days, project]);

  return { sessions, error };
}

function clipToWindow(s: SessionSummary, cutoff: string): SessionSummary | null {
  if (!s.daily || s.firstTimestamp.slice(0, 10) >= cutoff) return s;
  const totals = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  let totalCost = 0;
  let any = false;
  for (const [d, v] of Object.entries(s.daily)) {
    if (d < cutoff) continue;
    any = true;
    totalCost += v.cost;
    totals.input_tokens += v.input;
    totals.output_tokens += v.output;
    totals.cache_creation_input_tokens += v.cacheCreate;
    totals.cache_read_input_tokens += v.cacheRead;
  }
  if (!any) return null;
  const meta = {
    ...s.meta,
    timeline: s.meta.timeline?.filter((e) => e.ts.slice(0, 10) >= cutoff),
    compactEvents: s.meta.compactEvents?.filter((e) => e.timestamp.slice(0, 10) >= cutoff),
  };
  return { ...s, totals, totalCost, meta };
}

/** Number of prompts recorded in a session's timeline (capped by the parser). */
export function promptCount(s: SessionSummary): number {
  return (s.meta.timeline ?? []).filter((e) => e.kind === "prompt").length;
}
