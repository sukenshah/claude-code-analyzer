"use client";

import { useEffect, useState } from "react";
import type { ProjectSummary } from "@/lib/types";
import { useRefreshKey } from "./useRefresh";

let cache: { key: number; promise: Promise<ProjectSummary[]> } | null = null;

/** Projects sorted by cost (shared fetch for the sidebar and the project filter). */
export function useProjects(): ProjectSummary[] | null {
  const refreshKey = useRefreshKey();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  useEffect(() => {
    let alive = true;
    if (!cache || refreshKey !== cache.key) {
      cache = { key: refreshKey, promise: fetch("/api/projects").then((r) => (r.ok ? r.json() : [])).catch(() => []) };
    }
    cache.promise.then((p) => { if (alive) setProjects(p); });
    return () => { alive = false; };
  }, [refreshKey]);
  return projects;
}
