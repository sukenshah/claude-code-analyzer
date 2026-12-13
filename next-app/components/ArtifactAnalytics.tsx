import Link from "next/link";
import type { ArtifactAnalytics as Analytics, ArtifactRow } from "@claude-analyzer/analyzer";
import { safeHref } from "@/lib/url";
import { Card, DataTable, EmptyState, Skeleton, type Column } from "@/components/ui";
import { fmtCost, sessionHref, type SliceProps } from "./insights/shared";
import s from "./insights/Insights.module.css";

/** Artifact tracking: published pages/docs, versions, and the cost of the prompts that produced them. */
export function ArtifactAnalytics({ data, error }: SliceProps<Analytics>) {
  const cols: Column<ArtifactRow>[] = [
    {
      key: "a", header: "Artifact", truncate: true,
      render: (a) => {
        const href = safeHref(a.url);
        return (
          <>
            {href ? <a className={s.link} href={href} target="_blank" rel="noreferrer">{a.title ?? a.slug}</a> : (a.title ?? <span className={s.mono}>{a.slug}</span>)}
            {a.bySession[0] && <> · <Link className={s.link} href={sessionHref(a.bySession[0].sessionId)}>session</Link></>}
          </>
        );
      },
    },
    { key: "s", header: "Sessions", numeric: true, render: (a) => a.sessions.toLocaleString() },
    { key: "v", header: "Versions", numeric: true, render: (a) => a.versions.toLocaleString() },
    { key: "x", header: "Actions", render: (a) => <span className={s.mono}>{Object.entries(a.actions).map(([k, v]) => `${k}:${v}`).join(" ")}</span> },
    { key: "c", header: "Prompt cost", numeric: true, strong: true, render: (a) => <>{fmtCost(a.cost)}{a.promptsTruncated && <span title="Prompt list hit the cap: cost may be understated"> *</span>}</> },
    { key: "pv", header: "Per version", numeric: true, render: (a) => (a.versions ? fmtCost(a.costPerVersion) : "n/a") },
  ];
  return (
    <Card
      title="Artifacts"
      subtitle="Pages and docs Claude published; a prompt touching several artifacts counts fully toward each, so costs overlap. All time."
      meta={data && data.totalArtifacts > 0 ? `${data.totalArtifacts} artifacts · ${data.totalVersions} versions · ${fmtCost(data.totalCost)}` : undefined}
    >
      {error ? <EmptyState compact error title="Could not load artifacts">{error}</EmptyState>
        : !data ? <Skeleton lines={4} height={18} />
        : data.totalArtifacts === 0 ? <EmptyState compact title="No artifact activity found" />
        : (
          <>
            <DataTable caption="Artifacts by prompt cost" columns={cols} rows={data.artifacts.slice(0, 25)} rowKey={(a) => a.slug} />
            {(data.anyPromptsTruncated || data.artifacts.length > 25) && (
              <p className={s.small} style={{ marginTop: "var(--sp-3)" }}>
                {data.anyPromptsTruncated ? "* Prompt list hit the per-artifact cap; cost may be understated. " : ""}
                {data.artifacts.length > 25 ? `Showing 25 of ${data.artifacts.length}.` : ""}
              </p>
            )}
          </>
        )}
    </Card>
  );
}
