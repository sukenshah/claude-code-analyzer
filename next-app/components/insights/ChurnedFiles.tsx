import type { Efficiency } from "./shared";
import { Badge, Card, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import { fmtCost, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Row = Efficiency["codeChurn"]["rows"][number];

/** (For Quality & Output) Files edited most, with thrash flag and the cost of the prompts that edited them (rows overlap). */
export function ChurnedFiles({ data, error }: SliceProps<Efficiency["codeChurn"]>) {
  const cols: Column<Row>[] = [
    { key: "f", header: "File", truncate: true, render: (r) => <><span className={s.mono} title={r.path}>{r.path.length > 60 ? `…${r.path.slice(-59)}` : r.path}</span>{r.thrash && <> <Badge tone="warn">thrash</Badge></>}</> },
    { key: "p", header: "Project", truncate: true, render: (r) => r.projectName },
    { key: "s", header: "Sessions", numeric: true, render: (r) => r.sessions.toLocaleString() },
    { key: "e", header: "Edits", numeric: true, render: (r) => r.edits.toLocaleString() },
    { key: "pr", header: "Prompts", numeric: true, render: (r) => r.prompts.toLocaleString() },
    { key: "sn", header: "Snapshots", numeric: true, render: (r) => r.snapshots.toLocaleString() },
    { key: "rv", header: "Reverts", numeric: true, render: (r) => r.reverts.toLocaleString() },
    { key: "c", header: "Prompt cost", numeric: true, strong: true, render: (r) => fmtCost(r.cost) },
  ];
  return (
    <Card
      title="Most-churned files"
      subtitle={data ? `${data.totalEdits.toLocaleString()} edits across ${data.files.toLocaleString()} files in ${data.sessionsWithChurn.toLocaleString()} sessions; ${data.thrashFiles} thrash files (a revert, or 5+ edits over 3+ prompts), ${data.totalReverts} reverts. Cost is whole prompts, so rows overlap.` : undefined}
    >
      <Loadable data={data} error={error} isEmpty={(d) => d.rows.length === 0} emptyTitle="No file edits recorded">
        {(d) => <DataTable caption="Most-churned files" columns={cols} rows={d.rows} rowKey={(r) => r.projectName + r.path} />}
      </Loadable>
    </Card>
  );
}
