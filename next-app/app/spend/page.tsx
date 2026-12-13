"use client";

import { PageHeader } from "@/components/ui";
import { EfficiencyReport } from "@/components/EfficiencyReport";

// Placeholder until the /efficiency split (roadmap 4.4): renders the existing efficiency report.
export default function Page() {
  return (
    <>
      <PageHeader title="Spend" subtitle="Trend, models, prompts, cache economics, reconciliation, skills and artifacts" range={false} projectFilter={false} />
      <EfficiencyReport />
    </>
  );
}
