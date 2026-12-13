import Link from "next/link";
import type { ReactNode } from "react";
import s from "./KpiCard.module.css";

export type Tone = "neutral" | "ok" | "warn" | "bad";

export interface KpiCardProps {
  label: ReactNode;
  value: ReactNode;
  /** One muted line under the value; may contain a <Badge> or a toned <span>. */
  sub?: ReactNode;
  /** Colours the value: ok = good, warn, bad. Default neutral. */
  tone?: Tone;
  /** Makes the whole card a link to the detail page. */
  href?: string;
  title?: string;
}

export function KpiCard({ label, value, sub, tone = "neutral", href, title }: KpiCardProps) {
  const cls = [s.kpi, tone !== "neutral" && s[tone]].filter(Boolean).join(" ");
  const body = (
    <>
      <div className={s.label}>{label}</div>
      <div className={s.value}>{value}</div>
      {sub && <div className={s.sub}>{sub}</div>}
    </>
  );
  return href
    ? <Link href={href} className={cls} title={title}>{body}</Link>
    : <div className={cls} title={title}>{body}</div>;
}

/** Responsive row of KPI cards (auto-fit, min 200px each). Use 3–4 per page header. */
export function KpiRow({ children, "aria-label": label = "Key numbers" }: { children: ReactNode; "aria-label"?: string }) {
  return <section className={s.row} aria-label={label}>{children}</section>;
}
