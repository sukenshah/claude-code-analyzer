import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui";

/** KPI value: a Skeleton until `data` arrives (or "n/a" when the load failed), else `f(data)`. */
export function kv<T>(data: T | null | undefined, f: (d: T) => ReactNode, error?: string | null): ReactNode {
  if (data != null) return f(data);
  return error ? "n/a" : <Skeleton width={90} height={30} />;
}
export function ks<T>(data: T | null | undefined, f: (d: T) => ReactNode): ReactNode {
  return data != null ? f(data) : <Skeleton width={140} />;
}
