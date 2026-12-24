import type { ReactNode } from 'react';

/** Scrolls inside its own box so wide tables never make the page scroll sideways. */
export function Table({
  label,
  columns,
  children,
}: {
  label: string;
  columns: string[];
  children: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto rounded-3xl border border-line bg-surface"
    >
      <table className="w-full min-w-[40rem] text-left [&_td]:px-5 [&_td]:py-3 [&_th]:px-5 [&_th]:py-3">
        <thead className="text-sm text-muted">
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_tr]:border-t [&_tr]:border-line">{children}</tbody>
      </table>
    </div>
  );
}
