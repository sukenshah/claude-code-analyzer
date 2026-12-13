"use client";

import { useFilters, withFilters, type Filters } from "@/hooks/useFilters";
import { useApi } from "@/hooks/useRefresh";
import type { Efficiency } from "./shared";

/** One /api/efficiency fetch per page (honours the ?days / ?project filters); tabs share the result. */
export function useEfficiency(): { filters: Filters; data: Efficiency | null; error: string | null; loading: boolean } {
  const filters = useFilters();
  const res = useApi<Efficiency>(withFilters("/api/efficiency", filters.query));
  return { filters, ...res };
}
