import type { ReactNode } from "react";
import s from "./ShareBar.module.css";

export interface ShareRow {
  label: ReactNode;
  value: number;
  /** CSS colour, normally a token: "var(--m1)". Defaults to the model palette by index. */
  color?: string;
  key?: string;
}

export interface ShareBarProps {
  rows: ShareRow[];
  /** Denominator for the share; defaults to the sum of row values. */
  total?: number;
  /** Formats the value column, e.g. fmtCost. */
  format?: (v: number) => string;
  /** Show " · 61%" after the value. Default true. */
  showPct?: boolean;
  "aria-label"?: string;
}

const PALETTE = ["var(--m1)", "var(--m2)", "var(--m3)", "var(--m4)", "var(--m5)"];

/** Horizontal share rows: label, proportional bar, value · percent. */
export function ShareBar({ rows, total, format = (v) => v.toLocaleString(), showPct = true, ...rest }: ShareBarProps) {
  const denom = total ?? rows.reduce((a, r) => a + r.value, 0);
  return (
    <ul className={s.list} aria-label={rest["aria-label"]}>
      {rows.map((r, i) => {
        const pct = denom > 0 ? (r.value / denom) * 100 : 0;
        return (
          <li key={r.key ?? i} className={s.row}>
            <span className={s.label}>{r.label}</span>
            <span className={s.track} aria-hidden="true">
              <span className={s.fill} style={{ display: "block", width: `${Math.max(0, Math.min(100, pct))}%`, background: r.color ?? PALETTE[i % PALETTE.length] }} />
            </span>
            <span className={s.value}>
              {format(r.value)}{showPct && <span className={s.pct}> · {pct < 1 && pct > 0 ? "<1" : Math.round(pct)}%</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Map a model id to its categorical token: opus m1, sonnet m2, fable m3, haiku m4, else m5. */
export function modelColor(model: string): string {
  const m = model.toLowerCase();
  if (m.includes("opus")) return "var(--m1)";
  if (m.includes("sonnet")) return "var(--m2)";
  if (m.includes("fable")) return "var(--m3)";
  if (m.includes("haiku")) return "var(--m4)";
  return "var(--m5)";
}
