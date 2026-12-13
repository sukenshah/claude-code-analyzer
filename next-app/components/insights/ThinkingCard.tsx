import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtPct, fmtTokens, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Extended-thinking tokens (billed as output) and their estimated cost. */
export function ThinkingCard({ data, error }: SliceProps<Efficiency["thinking"]>) {
  return (
    <Card span={6} title="Thinking" subtitle="Extended-thinking tokens are billed as output tokens">
      <Loadable data={data} error={error} isEmpty={(d) => d.thinkingTokens === 0} emptyTitle="No thinking tokens recorded" lines={3}>
        {(d) => (
          <dl className={s.kv}>
            <dt>Thinking tokens</dt><dd>{fmtTokens(d.thinkingTokens)}</dd>
            <dt>Share of output tokens</dt><dd>{fmtPct(d.share * 100, 1)}</dd>
            <dt>Estimated cost</dt><dd>{fmtCost(d.estimatedCost)}</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
