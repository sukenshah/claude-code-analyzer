import type { ReactNode } from "react";
import s from "./Callout.module.css";

/** Highlighted note (tips, small-sample banners). */
export function Callout({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad" | "good"; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`${s.callout} ${s[tone]}`} role="note">
      {title && <div className={s.title}>{title}</div>}
      {children && <div>{children}</div>}
    </div>
  );
}
