import type { ReactNode } from "react";
import s from "./Badge.module.css";

export type BadgeTone = "neutral" | "accent" | "good" | "warn" | "bad";

export interface BadgeProps {
  tone?: BadgeTone;
  /** Monospace chip (ids, model names, branches). */
  mono?: boolean;
  /** Leading status dot in the badge colour. */
  dot?: boolean;
  outline?: boolean;
  title?: string;
  children: ReactNode;
}

export function Badge({ tone = "neutral", mono, dot, outline, title, children }: BadgeProps) {
  const cls = [s.badge, tone !== "neutral" && s[tone], mono && s.mono, outline && s.outline].filter(Boolean).join(" ");
  return <span className={cls} title={title}>{dot && <span className={s.dot} aria-hidden="true" />}{children}</span>;
}
