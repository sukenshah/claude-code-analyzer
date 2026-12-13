"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useProjects } from "@/hooks/useProjects";
import { ThemeToggle } from "./ThemeToggle";
import { ScanSplash } from "./ScanSplash";
import s from "./AppShell.module.css";

interface NavItem { href: string; label: string; /** Extra path prefixes that mark this item active. */ also?: string[] }

/** Sidebar information architecture (docs/UX_AUDIT.md §6). */
export const NAV_GROUPS: { label?: string; items: NavItem[] }[] = [
  { items: [
    { href: "/", label: "Overview" },
    { href: "/sessions", label: "Sessions", also: ["/session/"] },
  ] },
  { label: "Analyse", items: [
    { href: "/spend", label: "Spend" },
    { href: "/context", label: "Context & Memory", also: ["/compaction", "/context-limit"] },
    { href: "/agents", label: "Agents & Automation" },
    { href: "/time", label: "Time & Activity" },
    { href: "/quality", label: "Quality & Output" },
  ] },
  { label: "Find", items: [
    { href: "/history", label: "Prompt history" },
    { href: "/artifacts", label: "Artifacts" },
    { href: "/plans", label: "Plans" },
    { href: "/insights", label: "Claude insights" },
  ] },
];

export function isActive(pathname: string, item: NavItem): boolean {
  if (item.href === "/") return pathname === "/";
  const prefixes = [item.href, ...(item.also ?? [])];
  return prefixes.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"));
}

function fmtShort(usd: number): string {
  if (usd >= 1000) return `$${(usd / 1000).toFixed(1)}k`;
  if (usd >= 10) return `$${Math.round(usd)}`;
  return `$${usd.toFixed(2)}`;
}

function NavLink({ href, active, children, meta }: { href: string; active: boolean; children: ReactNode; meta?: ReactNode }) {
  return (
    <Link href={href} className={[s.link, active && s.active].filter(Boolean).join(" ")} aria-current={active ? "page" : undefined}>
      <span className={s.linkLabel}>{children}</span>
      {meta !== undefined && <span className={s.linkMeta}>{meta}</span>}
    </Link>
  );
}

/** App frame: grouped left sidebar (nav, projects with cost, About & help, theme) + main content column. */
export function AppShell({ children, banner }: { children: ReactNode; /** Rendered above page content (e.g. ConfigBanner). */ banner?: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const projects = useProjects();
  return (
    <div className={s.shell}>
      <ScanSplash />
      <a href="#main" className={s.skip}>Skip to content</a>
      <nav className={s.sidebar} aria-label="Main">
        <Link href="/" className={s.brand}>
          <svg className={s.brandIcon} width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 19V5M10 19V9M16 19v-6M22 19H2" /></svg>
          Usage Analyzer
        </Link>
        {NAV_GROUPS.map((g, i) => (
          <div key={g.label ?? i} className={s.group}>
            {g.label && <span className={s.groupLabel}>{g.label}</span>}
            {g.items.map((it) => <NavLink key={it.href} href={it.href} active={isActive(pathname, it)}>{it.label}</NavLink>)}
          </div>
        ))}
        {projects && projects.length > 0 && (
          <div className={s.group}>
            <span className={s.groupLabel}>Projects</span>
            {projects.slice(0, 8).map((p) => {
              const href = `/project/${encodeURIComponent(p.projectKey)}`;
              return <NavLink key={p.projectKey} href={href} active={pathname === href} meta={fmtShort(p.totalCost)}>{p.projectName}</NavLink>;
            })}
          </div>
        )}
        <div className={s.bottom}>
          <NavLink href="/info" active={pathname === "/info"}>About &amp; help</NavLink>
          <div className={s.themeRow}><span>Theme</span><ThemeToggle /></div>
        </div>
      </nav>
      <main id="main" className={s.main}>
        {banner}
        {children}
      </main>
    </div>
  );
}
