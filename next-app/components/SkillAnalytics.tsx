import type { SkillAnalytics as Analytics, SkillRow, SkillPluginRow, UnusedSkillRow } from "@claude-analyzer/analyzer";
import { Card, DataTable, EmptyState, Grid, Skeleton, type Column } from "@/components/ui";
import { fmtCost, fmtTokens, type SliceProps } from "./insights/shared";
import s from "./insights/Insights.module.css";

export type SkillSection = "skills" | "plugins" | "unused";

/**
 * Skill and plugin ROI: invocations, cost of prompts that used them, plugin rollup and skills listed but never used.
 * `sections` picks which cards render (Spend shows all; Agents shows plugins and unused).
 */
export function SkillAnalytics({ data, error, sections = ["skills", "plugins", "unused"] }: SliceProps<Analytics> & { sections?: SkillSection[] }) {
  const skillCols: Column<SkillRow>[] = [
    { key: "k", header: "Skill", truncate: true, render: (r) => <span className={s.mono}>{r.skill}</span> },
    { key: "p", header: "Plugin", render: (r) => r.plugin },
    { key: "n", header: "Calls", numeric: true, render: (r) => r.invocations.toLocaleString() },
    { key: "s", header: "Sessions", numeric: true, render: (r) => r.sessions.toLocaleString() },
    { key: "c", header: "Prompt cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
    { key: "a", header: "Avg / call", numeric: true, render: (r) => fmtCost(r.avgCostPerInvocation) },
  ];
  const pluginCols: Column<SkillPluginRow>[] = [
    { key: "p", header: "Plugin", render: (r) => <span className={s.mono}>{r.plugin}</span> },
    { key: "n", header: "Calls", numeric: true, render: (r) => r.invocations.toLocaleString() },
    { key: "u", header: "Used / listed", numeric: true, render: (r) => `${r.skillsInvoked} / ${r.skillsListed}` },
    { key: "c", header: "Prompt cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
    { key: "t", header: "Listing tokens", numeric: true, render: (r) => fmtTokens(r.estListingTokens) },
  ];
  const unusedCols: Column<UnusedSkillRow>[] = [
    { key: "k", header: "Skill", truncate: true, render: (r) => <span className={s.mono}>{r.skill}</span> },
    { key: "p", header: "Plugin", render: (r) => r.plugin },
    { key: "n", header: "Sessions listed in", numeric: true, render: (r) => r.listedSessions.toLocaleString() },
  ];
  const has = (k: SkillSection) => sections.includes(k);

  if (error) return <Card><EmptyState error title="Could not load skills">{error}</EmptyState></Card>;
  if (!data) return <Card title="Skills and plugins"><Skeleton lines={5} height={18} /></Card>;
  if (data.totalInvocations === 0 && data.listing.sessionsWithListing === 0) {
    return <Card title="Skills and plugins"><EmptyState compact title="No skill activity found" /></Card>;
  }
  return (
    <Grid>
      {has("skills") && (
        <Card span={12} title="Skills by invocations" subtitle="A prompt that used several skills counts fully toward each, so costs overlap" meta={data.skills.length > 25 ? "Top 25" : undefined}>
          <DataTable caption="Skills by invocations" columns={skillCols} rows={data.skills.slice(0, 25)} rowKey={(r) => r.skill} empty={<EmptyState compact title="No skill invocations in this range" />} />
        </Card>
      )}
      {has("plugins") && (
        <Card span={has("unused") ? 6 : 12} title="By plugin" subtitle="Cost de-duplicated within a plugin">
          <DataTable caption="Skills rolled up by plugin" columns={pluginCols} rows={data.plugins} rowKey={(r) => r.plugin} empty={<EmptyState compact title="No plugin data" />} />
        </Card>
      )}
      {has("unused") && (
        <Card span={has("plugins") ? 6 : 12} title="Listed but never invoked" subtitle="Skills paying context rent for nothing" meta={data.neverInvoked.length > 25 ? `25 of ${data.neverInvoked.length}` : undefined}>
          <DataTable caption="Skills never invoked" columns={unusedCols} rows={data.neverInvoked.slice(0, 25)} rowKey={(r) => r.skill} empty={<EmptyState compact title="Every listed skill was used" />} />
        </Card>
      )}
    </Grid>
  );
}
