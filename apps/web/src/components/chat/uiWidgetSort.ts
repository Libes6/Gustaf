import type { UiWidgetBlock, UiWidgetCell } from "@t3tools/contracts";

type Row = Extract<UiWidgetBlock, { type: "table" }>["rows"][number];

export interface UiWidgetSort {
  readonly column: number;
  readonly descending: boolean;
}

export const uiWidgetCellText = (cell: UiWidgetCell) =>
  typeof cell === "object" ? cell.text : String(cell);

const sortKey = (cell: UiWidgetCell | undefined): string | number =>
  typeof cell === "object" ? cell.sort : (cell ?? "");

// `numeric` orders "6:30" before "10:00".
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const compare = (a: string | number, b: string | number) =>
  typeof a === "number" && typeof b === "number" ? a - b : collator.compare(String(a), String(b));

/** Rows in display order, each with its original index as a stable key. */
export function sortUiWidgetRows(rows: ReadonlyArray<Row>, sort: UiWidgetSort | null) {
  const indexed = rows.map((row, index) => ({ row, index }));
  if (sort === null) return indexed;
  const direction = sort.descending ? -1 : 1;
  return indexed.sort(
    (a, b) =>
      direction * compare(sortKey(a.row.cells[sort.column]), sortKey(b.row.cells[sort.column])),
  );
}

/** Rows with the query in any cell, keeping their order. */
export function filterUiWidgetRows<T extends { readonly row: Row }>(
  rows: ReadonlyArray<T>,
  query: string,
) {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === "") return rows;
  return rows.filter(({ row }) =>
    row.cells.some((cell) => uiWidgetCellText(cell).toLocaleLowerCase().includes(needle)),
  );
}
