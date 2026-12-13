import type { ReactNode } from "react";
import s from "./EmptyState.module.css";

export interface EmptyStateProps {
  title: ReactNode;
  /** Why it is empty and how to fill it (e.g. "Run /insights to create facet files"). */
  children?: ReactNode;
  /** A link or button. */
  action?: ReactNode;
  /** Less padding, for use inside a small card. */
  compact?: boolean;
  /** Error styling (title in --bad). */
  error?: boolean;
}

export function EmptyState({ title, children, action, compact, error }: EmptyStateProps) {
  return (
    <div className={[s.empty, compact && s.compact, error && s.error].filter(Boolean).join(" ")} role={error ? "alert" : "status"}>
      <div className={s.title}>{title}</div>
      {children && <div className={s.body}>{children}</div>}
      {action}
    </div>
  );
}
