"use client";

import type { ReactNode } from "react";
import s from "./Segmented.module.css";

export interface SegmentedOption<V extends string | number | null> {
  value: V;
  label: ReactNode;
  /** Accessible name when label is an icon. */
  ariaLabel?: string;
}

export interface SegmentedProps<V extends string | number | null> {
  options: SegmentedOption<V>[];
  value: V;
  onChange: (v: V) => void;
  "aria-label": string;
  size?: "md" | "small";
}

/** Segmented control (radio-group semantics), e.g. range 7d/30d/All or the theme switch. */
export function Segmented<V extends string | number | null>({ options, value, onChange, size = "md", ...rest }: SegmentedProps<V>) {
  return (
    <span className={[s.group, size === "small" && s.small].filter(Boolean).join(" ")} role="radiogroup" aria-label={rest["aria-label"]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.ariaLabel}
            title={o.ariaLabel}
            className={[s.item, on && s.on].filter(Boolean).join(" ")}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </span>
  );
}
