"use client";

import { PageHeader, Tabs, useActiveTab, type TabDef } from "@/components/ui";
import { CompactionReport } from "@/components/CompactionReport";
import { ContextLimitReport } from "@/components/ContextLimitReport";

const TABS: TabDef[] = [
  { id: "compaction", label: "Compaction" },
  { id: "limits", label: "Limits" },
];

export default function ContextPage() {
  const tab = useActiveTab(TABS);
  return (
    <>
      <PageHeader title="Context & Memory" subtitle="How full the context gets, what compaction costs, and where limits are hit" range={false} projectFilter={false} />
      <Tabs tabs={TABS} aria-label="Context sections" />
      {tab === "compaction" && <CompactionReport />}
      {tab === "limits" && <ContextLimitReport />}
    </>
  );
}
