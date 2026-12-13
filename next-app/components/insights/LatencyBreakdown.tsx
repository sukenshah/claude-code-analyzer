import type { Efficiency } from "./shared";
import { Card, ShareBar } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtMs, type SliceProps } from "./shared";
import s from "./Insights.module.css";

/** Main-thread time split into thinking, streaming tool arguments and tool execution, plus subagent and self-reported time. */
export function LatencyBreakdown({ data, error }: SliceProps<Efficiency["latency"]>) {
  return (
    <Card
      span={7}
      title="Time split"
      subtitle={data ? `Main thread, ${data.coveredSessions} sessions with turn-duration records${data.uncoveredSessions > 0 ? ` (${data.uncoveredSessions} without are excluded)` : ""}` : undefined}
    >
      <Loadable data={data} error={error} isEmpty={(d) => d.turnWallMs === 0 && d.main.thinkingMs === 0 && d.main.toolExecMs === 0 && d.subagent.toolExecMs === 0} emptyTitle="No latency data recorded">
        {(d) => (
          <>
            <ShareBar
              aria-label="Where main-thread time goes"
              total={Math.max(d.turnWallMs, 1)}
              format={fmtMs}
              rows={[
                { key: "think", label: "Thinking", value: d.main.thinkingMs, color: "var(--m1)" },
                { key: "stream", label: "Streaming tool input", value: d.main.toolInputStreamMs, color: "var(--m2)" },
                { key: "exec", label: "Tool execution", value: d.main.toolExecWallMs, color: "var(--m3)" },
              ]}
            />
            <p className={s.note} style={{ marginTop: "var(--sp-3)" }}>
              Percentages are of {fmtMs(d.turnWallMs)} prompt wall time and overlap approximately: thinking and streaming happen inside API time.
              Tool execution is wall clock from tool call to result (parallel calls count once, gaps over 30 minutes ignored), so it includes time spent waiting for you to approve a tool or answer a question.
            </p>
            <dl className={s.kv}>
              <dt>Tool calls timed</dt><dd>{d.main.toolExecCount.toLocaleString()}{d.main.toolExecIgnored > 0 ? ` (${d.main.toolExecIgnored} ignored)` : ""}</dd>
              <dt>Tool time summed per call</dt><dd>{fmtMs(d.main.toolExecMs)}</dd>
              {(d.subagent.thinkingMs > 0 || d.subagent.toolExecMs > 0) && (<><dt>Subagent thinking / tool exec (parallel, not in shares)</dt><dd>{fmtMs(d.subagent.thinkingMs)} / {fmtMs(d.subagent.toolExecWallMs)}</dd></>)}
              {d.reported.sessions > 0 && (<><dt>Claude Code reported API / tool time ({d.reported.sessions} sessions)</dt><dd>{fmtMs(d.reported.apiMs)} / {fmtMs(d.reported.toolMs)}</dd></>)}
            </dl>
          </>
        )}
      </Loadable>
    </Card>
  );
}
