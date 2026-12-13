"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import s from "./Tabs.module.css";

export interface TabDef {
  id: string;
  label: ReactNode;
  /** Optional small count pill. */
  count?: number;
}

/** Active tab id from `?tab=` (falls back to the first tab when missing or unknown). */
export function useActiveTab(tabs: TabDef[], param = "tab"): string {
  const params = useSearchParams();
  const t = params.get(param);
  return tabs.some((x) => x.id === t) ? t! : tabs[0]!.id;
}

export interface TabsProps {
  tabs: TabDef[];
  /** URL search param holding the active tab. Default "tab". */
  param?: string;
  "aria-label"?: string;
}

/**
 * Underline tab strip driven by the URL (`?tab=<id>`). Other params (days, project) are preserved.
 * Render the panel yourself: `const tab = useActiveTab(TABS); {tab === "limits" && <Limits/>}`.
 */
export function Tabs({ tabs, param = "tab", ...rest }: TabsProps) {
  const pathname = usePathname();
  const params = useSearchParams();
  const active = useActiveTab(tabs, param);
  return (
    <nav className={s.tabs} aria-label={rest["aria-label"] ?? "Sections"}>
      {tabs.map((t) => {
        const q = new URLSearchParams(params.toString());
        q.set(param, t.id);
        const on = t.id === active;
        return (
          <Link key={t.id} href={`${pathname}?${q.toString()}`} scroll={false} className={[s.tab, on && s.on].filter(Boolean).join(" ")} aria-current={on ? "page" : undefined}>
            {t.label}
            {t.count !== undefined && <span className={s.count}>{t.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
