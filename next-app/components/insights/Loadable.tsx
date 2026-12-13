import type { ReactNode } from "react";
import { EmptyState, Skeleton } from "@/components/ui";

/** Card body states: Skeleton while `data` is null, EmptyState on error or when `isEmpty`, else the render prop. */
export function Loadable<T>({ data, error, isEmpty, emptyTitle = "Nothing recorded", emptyHint, lines = 4, children }: {
  data: T | null | undefined;
  error?: string | null;
  isEmpty?: (d: T) => boolean;
  emptyTitle?: ReactNode;
  emptyHint?: ReactNode;
  lines?: number;
  children: (d: T) => ReactNode;
}) {
  if (error) return <EmptyState compact error title="Could not load">{error}</EmptyState>;
  if (data == null) return <Skeleton lines={lines} height={18} />;
  if (isEmpty?.(data)) return <EmptyState compact title={emptyTitle}>{emptyHint}</EmptyState>;
  return <>{children(data)}</>;
}
