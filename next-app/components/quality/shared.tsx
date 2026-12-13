import { Badge, type BadgeTone } from "@/components/ui";
import { prettify } from "../insights/shared";

const OUTCOME_TONE: Record<string, BadgeTone> = {
  fully_achieved: "good",
  mostly_achieved: "good",
  partially_achieved: "warn",
  unclear_from_transcript: "neutral",
  not_achieved: "bad",
};

export function OutcomeBadge({ outcome }: { outcome: string | null }) {
  return outcome ? <Badge tone={OUTCOME_TONE[outcome] ?? "neutral"}>{prettify(outcome)}</Badge> : <>n/a</>;
}

export const fmtDuration = (min: number) => (min >= 60 ? `${(min / 60).toFixed(1)}h` : `${Math.round(min)}m`);
export const fmtNum = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
/** Counts record to ShareBar rows, largest first. */
export const countRows = (m: Record<string, number>, color?: string) =>
  Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: prettify(k), value: n, color }));
