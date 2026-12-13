import type { Efficiency } from "./shared";
import { Card, CardDivider, DataTable, type Column } from "@/components/ui";
import { Loadable } from "./Loadable";
import type { SliceProps } from "./shared";
import s from "./Insights.module.css";

type Data = Efficiency["apiRequests"];
type Row = { model?: string; modelN?: number; effort?: string; effortN?: number; route?: string; routeN?: number };

/** (For Quality & Output) API-request shape and routing: requested model, effort and route counts, tool/system size proxies, model mismatches. */
export function ApiRequests({ data, error }: SliceProps<Data>) {
  const cols: Column<Row>[] = [
    { key: "m", header: "Requested model", render: (r) => <span className={s.mono}>{r.model ?? ""}</span> },
    { key: "mn", header: "Requests", numeric: true, render: (r) => r.modelN ?? "" },
    { key: "e", header: "Effort", render: (r) => r.effort ?? "" },
    { key: "en", header: "Requests", numeric: true, render: (r) => r.effortN ?? "" },
    { key: "r", header: "Route", render: (r) => r.route ?? "" },
    { key: "rn", header: "Records", numeric: true, render: (r) => r.routeN ?? "" },
  ];
  return (
    <Card
      title="API requests"
      subtitle={data ? `${data.requests.toLocaleString()} requests in ${data.sessionsWithRequests} sessions · tools per request avg ${data.avgToolCount} (max ${data.maxToolCount}) · tool-definition chars avg ${Math.round(data.avgToolChars / 1000)}K · system chars avg ${Math.round(data.avgSystemChars / 1000)}K · ${data.withContextEdits} with context-management edits` : undefined}
    >
      <Loadable data={data} error={error} isEmpty={(d) => d.requests === 0} emptyTitle="No API request records">
        {(d) => {
          const n = Math.min(8, Math.max(d.byModel.length, d.byEffort.length, d.routes.length, 1));
          const rows: Row[] = Array.from({ length: n }, (_, i) => ({
            model: d.byModel[i]?.model, modelN: d.byModel[i]?.requests,
            effort: d.byEffort[i]?.effort, effortN: d.byEffort[i]?.requests,
            route: d.routes[i]?.route, routeN: d.routes[i]?.records,
          }));
          return (
            <>
              <DataTable caption="API requests by model, effort and route" columns={cols} rows={rows} rowKey={(_, i) => String(i)} />
              <CardDivider />
              <p className={s.note} style={{ margin: 0 }}>
                Requested vs actual model: {d.mismatchCount} mismatches of {d.compared} compared.
                {d.mismatches.length > 0 && ` ${d.mismatches.slice(0, 5).map((m) => `${m.pair} (${m.requests})`).join("; ")}`}
              </p>
            </>
          );
        }}
      </Loadable>
    </Card>
  );
}
