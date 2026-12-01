import { describe, expect, it } from "vite-plus/test";

import { filterUiWidgetRows, sortUiWidgetRows, uiWidgetCellText } from "./uiWidgetSort";

const rows = [
  { cells: [{ text: "30.11", sort: 1130 }, "10:00"] },
  { cells: [{ text: "01.12", sort: 1201 }, "6:30"] },
];

const column = (index: number, descending = false) =>
  sortUiWidgetRows(rows, { column: index, descending }).map(({ row }) =>
    uiWidgetCellText(row.cells[index]!),
  );

describe("sortUiWidgetRows", () => {
  it("orders by a cell's sort value, and numbers inside text numerically", () => {
    expect(column(0)).toEqual(["30.11", "01.12"]);
    expect(column(0, true)).toEqual(["01.12", "30.11"]);
    expect(column(1)).toEqual(["6:30", "10:00"]);
  });
});

describe("filterUiWidgetRows", () => {
  it("matches the shown text, not the sort value", () => {
    const indexed = sortUiWidgetRows(rows, null);
    expect(filterUiWidgetRows(indexed, " 01.1 ").map(({ index }) => index)).toEqual([1]);
    expect(filterUiWidgetRows(indexed, "1201")).toEqual([]);
  });
});
