import s from "./Heatmap.module.css";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Rows are displayed Mon..Sun; values stay indexed 0=Sun..6=Sat (JS getUTCDay). */
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const TICKS: Record<number, string> = { 0: "00", 6: "06", 12: "12", 18: "18", 23: "23" };

export interface HeatmapProps {
  /** values[weekday 0=Sun..6=Sat][hour 0..23]. */
  values: number[][];
  /** Value formatter for cell titles, e.g. fmtCost. */
  format?: (v: number) => string;
  /** Extra text per cell title, e.g. "12 turns · 3 prompts". */
  describe?: (weekday: number, hour: number) => string | undefined;
  /** Accessible name of the whole grid. */
  label: string;
  /** Small muted footnote left of the legend (e.g. "UTC"). */
  note?: string;
}

/** Step 0 only for zero; otherwise 1–4 by share of the max value (linear quartiles). */
export function heatStep(v: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (!(v > 0) || !(max > 0)) return 0;
  return Math.min(4, 1 + Math.floor((v / max) * 4 - 1e-9)) as 1 | 2 | 3 | 4;
}

/** 7 weekday × 24 hour grid on the heat ramp (--h0..--h4). Never draw hour/weekday as bar charts. */
export function Heatmap({ values, format = (v) => v.toLocaleString(), describe, label, note }: HeatmapProps) {
  const max = Math.max(0, ...values.flat());
  const steps = [s.c0, s.c1, s.c2, s.c3, s.c4];
  return (
    <div className={s.wrap}>
      <div className={s.grid} role="group" aria-label={label}>
        {DISPLAY_ORDER.map((d) => (
          <div key={d} style={{ display: "contents" }}>
            <span className={s.day} aria-hidden="true">{DAY_NAMES[d]}</span>
            {Array.from({ length: 24 }, (_, h) => {
              const v = values[d]?.[h] ?? 0;
              const extra = describe?.(d, h);
              const t = `${DAY_NAMES[d]} ${String(h).padStart(2, "0")}:00: ${format(v)}${extra ? ` · ${extra}` : ""}`;
              return <span key={h} className={`${s.cell} ${steps[heatStep(v, max)]}`} title={t} aria-label={t} role="img" />;
            })}
          </div>
        ))}
      </div>
      <div className={s.hours} aria-hidden="true">
        <span />
        {Array.from({ length: 24 }, (_, h) => <span key={h}>{TICKS[h] ?? ""}</span>)}
      </div>
      <div className={s.foot}>
        {note && <span className={s.note}>{note}</span>}
        <span className={s.legend} aria-hidden="true">
          less {steps.map((c, i) => <span key={i} className={`${s.swatch} ${c}`} />)} more
        </span>
      </div>
    </div>
  );
}
