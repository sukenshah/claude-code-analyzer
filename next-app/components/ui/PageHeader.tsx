"use client";

import type { ReactNode } from "react";
import { RANGE_OPTIONS, useFilters } from "@/hooks/useFilters";
import { useProjects } from "@/hooks/useProjects";
import { Segmented } from "./Segmented";
import { RefreshControl } from "./RefreshControl";
import s from "./PageHeader.module.css";

export interface PageHeaderProps {
  title: ReactNode;
  /** One muted line: scope, counts, date range. */
  subtitle?: ReactNode;
  /** Extra controls placed before the standard ones. */
  actions?: ReactNode;
  /** Show the 7d / 30d / All range control (URL `days`). Default true. */
  range?: boolean;
  /** Show the project select (URL `project`). Default true. */
  projectFilter?: boolean;
  /** Show "scanned … ago" + Refresh. Default true. */
  refresh?: boolean;
}

/** Range control bound to the URL `days` param. */
export function RangeControl() {
  const { days, setDays } = useFilters();
  return (
    <Segmented<number | null>
      aria-label="Time range"
      value={days}
      onChange={setDays}
      options={RANGE_OPTIONS.map((o) => ({ value: o.days, label: o.label }))}
    />
  );
}

/** Project select bound to the URL `project` param (project key). */
export function ProjectSelect() {
  const { project, setProject } = useFilters();
  const projects = useProjects();
  return (
    <select className={s.select} aria-label="Project filter" value={project ?? ""} onChange={(e) => setProject(e.target.value || null)}>
      <option value="">All projects</option>
      {(projects ?? []).map((p) => <option key={p.projectKey} value={p.projectKey}>{p.projectName}</option>)}
    </select>
  );
}

export function PageHeader({ title, subtitle, actions, range = true, projectFilter = true, refresh = true }: PageHeaderProps) {
  return (
    <header className={s.header}>
      <div className={s.lead}>
        <h1 className={s.title}>{title}</h1>
        {subtitle && <p className={s.subtitle}>{subtitle}</p>}
      </div>
      <div className={s.right}>
        {actions}
        {range && <RangeControl />}
        {projectFilter && <ProjectSelect />}
        {refresh && <RefreshControl />}
      </div>
    </header>
  );
}
