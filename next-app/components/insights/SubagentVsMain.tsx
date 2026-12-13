import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, fmtPct, fmtTokens, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Main-thread vs subagent share of cost and tokens, as a split bar. */
export function SubagentVsMain({ data, error }: SliceProps<Efficiency["subagentShare"]>) {
  return (
    <Card title="Main thread vs subagents" subtitle="How much spend goes to spawned task agents">
      <Loadable data={data} error={error} isEmpty={(d) => d.mainCost + d.subagentCost === 0} emptyTitle="No spend in this range" lines={2}>
        {(d) => (
          <>
            <div className={s.splitbar} role="img" aria-label={`Main thread ${fmtPct(100 - d.subagentCostPct)}, subagents ${fmtPct(d.subagentCostPct)} of cost`}>
              <span className={s.c1} style={{ width: `${100 - d.subagentCostPct}%` }} />
              <span className={s.c3} style={{ width: `${d.subagentCostPct}%` }} />
            </div>
            <div className={s.legend}>
              <span><i className={`${s.swatch} ${s.c1}`} />Main thread {fmtCost(d.mainCost)} · {fmtTokens(d.mainTokens)} tokens</span>
              <span><i className={`${s.swatch} ${s.c3}`} />Subagents {fmtCost(d.subagentCost)} · {fmtTokens(d.subagentTokens)} tokens · {fmtPct(d.subagentCostPct, 1)}</span>
            </div>
          </>
        )}
      </Loadable>
    </Card>
  );
}
