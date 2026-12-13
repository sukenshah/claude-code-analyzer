import type { EfficiencyInsights, CodeChurn, ApiRequestStats } from "@claude-analyzer/analyzer";

/** Response of /api/efficiency. */
export type Efficiency = EfficiencyInsights & { codeChurn: CodeChurn; apiRequests: ApiRequestStats };

/** Props every insight card takes: its data slice plus the page-level load error. `null`/`undefined` data = loading. */
export interface SliceProps<T> { data: T | null | undefined; error?: string | null }

export function prettify(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
export function fmtCost(n: number): string {
  if (n > 0 && n < 0.005) return "<$0.01";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function fmtSigned(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}${fmtCost(Math.abs(n))}`;
}
export function fmtPct(n: number, digits = 0): string {
  return `${n.toFixed(digits)}%`;
}
export function fmtDelta(pct: number): string {
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}
export function fmtTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}
export function fmtSec(s: number): string {
  return s >= 60 ? `${(s / 60).toFixed(1)}m` : `${s.toFixed(0)}s`;
}
export function fmtMs(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)}h`;
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)}min`;
  return `${(ms / 1000).toFixed(1)}s`;
}
export const shortId = (id: string) => id.slice(0, 8);
export const sessionHref = (id: string) => `/session/${encodeURIComponent(id)}`;

export const ORIGIN_LABELS: Record<string, string> = {
  human: "Typed by you",
  peer: "Agent / other session",
  task_notification: "Background task notification",
  scheduled: "Scheduled task",
  auto_continuation: "Auto-continuation",
  coordinator: "Coordinator",
  unknown: "Unknown",
};
