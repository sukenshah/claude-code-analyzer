"use client";

import { PageHeader } from "@/components/ui";
import { EfficiencyReport } from "@/components/EfficiencyReport";

// Placeholder until the /efficiency split (roadmap 4.4): renders the existing efficiency report.
export default function Page() {
  return (
    <>
      <PageHeader title="Agents & Automation" subtitle="Subagents, background tasks, hooks, skills and permissions" range={false} projectFilter={false} />
      <EfficiencyReport />
    </>
  );
}
