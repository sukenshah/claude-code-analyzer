"use client";

import { useEffect, useMemo, useState } from "react";
import type { ProjectDetail, SessionSummary } from "@/lib/types";
import { useProjects } from "./useProjects";

/**
 * Every session across all projects (one /api/projects/<key> call per project), newest activity first.
 * Optional days/project filters use the analyzer's filterSessions semantics: a session is in range when its
 * last activity falls inside the window, and its whole cost counts.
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
    return all.filter((s) => (!cutoff || s.lastTimestamp.slice(0, 10) >= cutoff) && (!project || s.projectKey === project));
  }, [all, days, project]);

  return { sessions, error };
}

/** Number of prompts recorded in a session's timeline (capped by the parser). */
export function promptCount(s: SessionSummary): number {
  return (s.meta.timeline ?? []).filter((e) => e.kind === "prompt").length;
}
