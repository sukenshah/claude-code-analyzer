"use client";

import { PageHeader, Tabs, useActiveTab, type TabDef } from "@/components/ui";
import { useEfficiency } from "../insights/useEfficiency";
import { ContextSize } from "../insights/ContextSize";
import { CompactionTab } from "./CompactionTab";
import { LimitsTab } from "./LimitsTab";
import { InstructionsMemoryTab } from "./InstructionsMemoryTab";

const TABS: TabDef[] = [
  { id: "size", label: "Context size" },
  { id: "compaction", label: "Compaction" },
  { id: "limits", label: "Limits" },
  { id: "instructions", label: "Instructions & memory" },
];

/** /context: context growth, compaction, limit hits and instruction/memory overhead. Context size follows the filters; other tabs are all time. */
export function ContextReport() {
  const tab = useActiveTab(TABS);
  const { data: eff, error } = useEfficiency();
  return (
    <>
      <PageHeader title="Context & Memory" subtitle="Context growth, compaction, limit hits and instruction overhead. Only the Context size tab honours the range and project filters; the other tabs cover all time." />
      <Tabs tabs={TABS} aria-label="Context sections" />
      {tab === "size" && <ContextSize data={eff?.context} error={error} />}
      {tab === "compaction" && <CompactionTab />}
      {tab === "limits" && <LimitsTab eff={eff} effError={error} />}
      {tab === "instructions" && <InstructionsMemoryTab />}
    </>
  );
}
