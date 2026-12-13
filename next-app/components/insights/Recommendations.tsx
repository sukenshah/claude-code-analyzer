import Link from "next/link";
import type { Recommendation, RecommendationEvidence } from "@claude-analyzer/analyzer";
import { Badge, Card, type BadgeTone } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtPct, fmtTokens, prettify, type SliceProps } from "./shared";
import s from "./Recommendations.module.css";

const CONFIDENCE_TONE: Record<Recommendation["confidence"], BadgeTone> = { high: "good", medium: "accent", low: "neutral" };

export function fmtEvidence(e: RecommendationEvidence): string {
  const v = e.unit === "usd" ? fmtCost(e.value) : e.unit === "tokens" ? fmtTokens(e.value) : e.unit === "pct" ? fmtPct(e.value) : Math.round(e.value).toLocaleString();
  return `${e.label}: ${v}`;
}

/** Ranked savings actions with estimated monthly impact. `query` (days/project) is carried onto each link. */
export function Recommendations({ data, error, query = "" }: SliceProps<Recommendation[]> & { query?: string }) {
  return (
    <Card span={12} title="Recommendations" subtitle="Upper-bound monthly savings, extrapolated from the selected range to 30 days. Items overlap (do not add them up) and rest on the stated assumptions.">
      <Loadable data={data} error={error} isEmpty={(d) => d.length === 0} emptyTitle="No recommendations" emptyHint="No signal above the minimum estimated saving in this range.">
        {(d) => (
          <ol className={s.list}>
            {d.map((r) => (
              <li key={r.id} className={s.item}>
                <div className={s.head}>
                  <Link className={s.title} href={r.href.includes("?") ? `${r.href}${query ? `&${query}` : ""}` : `${r.href}${query ? `?${query}` : ""}`}>{r.title}</Link>
                  <span className={s.badges}>
                    <Badge tone="good">Save up to ~{fmtCost(r.estMonthlySavings)}/mo</Badge>
                    <Badge tone={CONFIDENCE_TONE[r.confidence]}>{r.confidence} confidence</Badge>
                    <Badge outline>{prettify(r.category)}</Badge>
                  </span>
                </div>
                <p className={s.detail}>{r.detail}</p>
                <p className={s.evidence}>{r.evidence.map(fmtEvidence).join(" · ")}</p>
              </li>
            ))}
          </ol>
        )}
      </Loadable>
    </Card>
  );
}
