import type { ReactNode } from "react";
import s from "./DataTable.module.css";

/** Raw class names for hand-written tables: <table className={tableStyles.table}>, <td className={tableStyles.num}>. */
export const tableStyles = s;

export interface Column<T> {
  key: string;
  header: ReactNode;
  /** Right-aligned tabular numbers. */
  numeric?: boolean;
  /** Bold cell (e.g. the cost column). */
  strong?: boolean;
  /** Ellipsis at 360px. */
  truncate?: boolean;
  width?: string | number;
  render: (row: T, index: number) => ReactNode;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  /** Shown in place of the body when rows is empty. */
  empty?: ReactNode;
  caption?: string;
}

export function DataTable<T>({ columns, rows, rowKey, empty, caption }: DataTableProps<T>) {
  if (rows.length === 0 && empty) return <>{empty}</>;
  return (
    <div className={s.scroll}>
      <table className={s.table}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.numeric ? s.num : undefined} style={c.width ? { width: c.width } : undefined} scope="col">{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={rowKey(r, i)}>
              {columns.map((c) => (
                <td key={c.key} className={[c.numeric && s.num, c.strong && s.strong, c.truncate && s.truncate].filter(Boolean).join(" ") || undefined}>
                  {c.render(r, i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
