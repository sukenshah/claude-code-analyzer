import { Fragment } from "react";
import type { Efficiency } from "./shared";
import { Card } from "@/components/ui";
import { Loadable } from "./Loadable";
import { prettify, type SliceProps } from "./shared";
import s from "./Insights.module.css";

type Data = { permissionDenials: Efficiency["permissionDenials"]; apiErrors: number };

/** (For Quality & Output) Permission denials by kind and the count of failed API requests. */
export function DenialsApiErrors({ data, error }: SliceProps<Data>) {
  return (
    <Card title="Permission denials and API errors" subtitle="Tool calls denied, and requests that failed (connection, rate limit, server)">
      <Loadable data={data} error={error} isEmpty={(d) => d.permissionDenials.length === 0 && d.apiErrors === 0} emptyTitle="No denials or API errors" lines={3}>
        {(d) => (
          <dl className={s.kv}>
            {d.permissionDenials.map((x) => (<Fragment key={x.kind}><dt>Denied: {prettify(x.kind)}</dt><dd>{x.count.toLocaleString()}</dd></Fragment>))}
            <dt>API errors</dt><dd className={d.apiErrors > 0 ? s.bad : undefined}>{d.apiErrors.toLocaleString()}</dd>
          </dl>
        )}
      </Loadable>
    </Card>
  );
}
