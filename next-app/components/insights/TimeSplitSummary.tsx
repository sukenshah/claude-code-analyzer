import Link from "next/link";
import type { Efficiency } from "./shared";
import { Card, ShareBar } from "@/components/ui";
import { Loadable } from "./Loadable";
import type { SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Compact thinking / streaming / tool-execution shares of main-thread wall time, linking to the Where time goes tab. */
export function TimeSplitSummary({ data, error, href }: SliceProps<Efficiency["latency"]> & { href: string }) {
  return (
    <Card title="Where time goes" subtitle="Share of main-thread prompt wall time" meta={<Link className={s.link} href={href}>Details →</Link>}>
      <Loadable data={data} error={error} isEmpty={(d) => d.turnWallMs === 0} emptyTitle="No turn-duration records" emptyHint="Needs sessions with system/turn_duration records." lines={3}>
        {(d) => (
          <ShareBar
            aria-label="Share of wall time"
            total={100}
            format={(v) => `${v.toFixed(1)}%`}
            showPct={false}
            rows={[
              { key: "think", label: "Thinking", value: d.shares.thinking, color: "var(--m1)" },
              { key: "stream", label: "Streaming tool input", value: d.shares.toolInputStream, color: "var(--m2)" },
              { key: "exec", label: "Tool execution", value: d.shares.toolExec, color: "var(--m3)" },
            ]}
          />
        )}
      </Loadable>
    </Card>
  );
}
