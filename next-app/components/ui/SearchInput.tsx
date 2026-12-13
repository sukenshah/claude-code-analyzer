"use client";

import s from "./SearchInput.module.css";

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Accessible name (defaults to the placeholder). */
  "aria-label"?: string;
  className?: string;
}

/** Plain search field: 36px, token colours, accent focus ring. Layout (margin, flex) comes from `className`. */
export function SearchInput({ value, onChange, placeholder = "Search…", className, ...rest }: SearchInputProps) {
  return (
    <input
      className={[s.search, className].filter(Boolean).join(" ")}
      type="search"
      placeholder={placeholder}
      aria-label={rest["aria-label"] ?? placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
