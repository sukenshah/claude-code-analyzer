"use client";

import { PageHeader, Tabs, useActiveTab, type TabDef } from "@/components/ui";
import { useEfficiency } from "../insights/useEfficiency";
import { ContextSize } from "../insights/ContextSize";
import { CompactionTab } from "./CompactionTab";
import { LimitsTab } from "./LimitsTab";
import { InstructionsMemoryTab } from "./InstructionsMemoryTab";
import { ContextTaxTab } from "./ContextTaxTab";

const TABS: TabDef[] = [
  { id: "size", label: "Context size" },
  { id: "tax", label: "Context tax" },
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
      <PageHeader title="Context & Memory" subtitle="Context growth, compaction, limit hits and instruction overhead. Only the Context size and Context tax tabs honour the range and project filters; the other tabs cover all time." />
      <Tabs tabs={TABS} aria-label="Context sections" />
      {tab === "size" && <ContextSize data={eff?.context} error={error} />}
      {tab === "tax" && <ContextTaxTab />}
      {tab === "compaction" && <CompactionTab />}
      {tab === "limits" && <LimitsTab eff={eff} effError={error} />}
      {tab === "instructions" && <InstructionsMemoryTab />}
    </>
  );
}
