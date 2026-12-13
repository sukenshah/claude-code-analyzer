"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Range options shown by the header control. `null` = all time. */
export const RANGE_OPTIONS = [
  { label: "7d", days: 7 },
  { label: "30d", days: 30 },
  { label: "All", days: null },
] as const;

export interface Filters {
  /** Look-back window in days, or null for all time. URL param `days`. */
  days: number | null;
  /** Project key filter, or null for all projects. URL param `project`. */
  project: string | null;
  setDays: (days: number | null) => void;
  setProject: (project: string | null) => void;
  /** `days=..&project=..` (only the set ones), ready to append to an API URL. Empty string when unfiltered. */
  query: string;
}

/**
 * Global range + project filter, stored in the URL (`?days=30&project=<key>`) so views are shareable and
 * survive reloads. Components using this must render under a <Suspense> boundary (the root layout provides one).
 */
export function useFilters(): Filters {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const rawDays = Number(params.get("days"));
  const days = Number.isFinite(rawDays) && rawDays > 0 ? rawDays : null;
  const project = params.get("project") || null;

  const update = useCallback((key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [params, router, pathname]);

  const setDays = useCallback((d: number | null) => update("days", d === null ? null : String(d)), [update]);
  const setProject = useCallback((p: string | null) => update("project", p), [update]);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (days !== null) q.set("days", String(days));
    if (project) q.set("project", project);
    return q.toString();
  }, [days, project]);

  return { days, project, setDays, setProject, query };
}

/** Append the filter query to an API path: withFilters("/api/skills", query) → "/api/skills?days=7". */
export function withFilters(path: string, query: string): string {
  if (!query) return path;
  return path + (path.includes("?") ? "&" : "?") + query;
}
