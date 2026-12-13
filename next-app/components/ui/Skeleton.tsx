import type { CSSProperties } from "react";
import s from "./Skeleton.module.css";

export interface SkeletonProps {
  width?: CSSProperties["width"];
  height?: CSSProperties["height"];
  /** Render N stacked text lines (last one 60% wide) instead of one block. */
  lines?: number;
  radius?: CSSProperties["borderRadius"];
}

/** Grey pulsing placeholder; respects prefers-reduced-motion. */
export function Skeleton({ width = "100%", height = 14, lines, radius }: SkeletonProps) {
  if (lines && lines > 1) {
    return (
      <span className={s.lines} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => (
          <span key={i} className={s.sk} style={{ width: i === lines - 1 ? "60%" : width, height, borderRadius: radius }} />
        ))}
      </span>
    );
  }
  return <span className={s.sk} style={{ width, height, borderRadius: radius }} aria-hidden="true" />;
}
