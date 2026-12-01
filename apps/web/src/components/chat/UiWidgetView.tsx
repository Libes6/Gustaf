import type { UiWidget, UiWidgetBlock, UiWidgetCell } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";
import {
  filterUiWidgetRows,
  sortUiWidgetRows,
  uiWidgetCellText,
  type UiWidgetSort,
} from "./uiWidgetSort";

type TableBlock = Extract<UiWidgetBlock, { type: "table" }>;
type CardsBlock = Extract<UiWidgetBlock, { type: "cards" }>;
type Tone = NonNullable<CardsBlock["items"][number]["tone"]>;

// A short table is read at a glance; a filter would only take space.
const FILTER_MIN_ROWS = 9;

const TONE_TEXT: Record<Tone, string> = {
  muted: "text-muted-foreground",
  success: "text-success-foreground",
  warning: "text-warning-foreground",
  danger: "text-destructive-foreground",
};

function Cards({ block }: { block: CardsBlock }) {
  return (
    <div className="flex flex-col gap-2">
      {block.title ? <div className="text-sm font-medium">{block.title}</div> : null}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2">
        {block.items.map((item, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a finished result never reorders
          <Card key={index}>
            <CardHeader>
              <CardDescription>{item.label}</CardDescription>
              <div
                className={cn(
                  "text-2xl font-semibold tracking-tight wrap-break-word tabular-nums",
                  item.tone && TONE_TEXT[item.tone],
                )}
              >
                {item.value}
              </div>
              {item.detail ? <CardDescription>{item.detail}</CardDescription> : null}
            </CardHeader>
          </Card>
        ))}
      </div>
    </div>
  );
}

function SortableTable({ block }: { block: TableBlock }) {
  const gt = useGT();
  const [sort, setSort] = useState<UiWidgetSort | null>(null);
  const [query, setQuery] = useState("");
  const rows = filterUiWidgetRows(sortUiWidgetRows(block.rows, sort), query);
  const align = (column: number) => (block.columns[column]?.align === "right" ? "text-right" : "");
  // Ascending, descending, then back to the order the agent sent.
  const toggle = (column: number) =>
    setSort(
      sort?.column !== column
        ? { column, descending: false }
        : sort.descending
          ? null
          : { column, descending: true },
    );
  const renderCells = (cells: ReadonlyArray<UiWidgetCell>, tone?: Tone) =>
    cells.map((cell, column) => (
      // oxlint-disable-next-line react/no-array-index-key -- cells are positional
      <TableCell key={column}>
        <div
          className={cn(
            "min-w-max max-w-80 whitespace-normal tabular-nums",
            align(column),
            tone && TONE_TEXT[tone],
          )}
        >
          {uiWidgetCellText(cell)}
        </div>
      </TableCell>
    ));

  return (
    <Card>
      {block.title || block.description ? (
        <CardHeader>
          {block.title ? <CardTitle>{block.title}</CardTitle> : null}
          {block.description ? <CardDescription>{block.description}</CardDescription> : null}
        </CardHeader>
      ) : null}
      {block.rows.length >= FILTER_MIN_ROWS ? (
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={gt("Filter rows…")}
          aria-label={gt("Filter rows…")}
        />
      ) : null}
      <Table variant="data">
        <TableHeader>
          <TableRow>
            {block.columns.map((column, index) => {
              const active = sort?.column === index ? sort : null;
              const Arrow = !active
                ? ArrowUpDownIcon
                : active.descending
                  ? ArrowDownIcon
                  : ArrowUpIcon;
              return (
                <TableHead
                  // oxlint-disable-next-line react/no-array-index-key -- columns are positional
                  key={index}
                  aria-sort={active ? (active.descending ? "descending" : "ascending") : undefined}
                >
                  <div className={cn("-mx-2 flex", column.align === "right" && "justify-end")}>
                    <Button type="button" variant="ghost" size="xs" onClick={() => toggle(index)}>
                      {column.label}
                      <Arrow />
                    </Button>
                  </div>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ row, index }) => (
            <TableRow key={index}>{renderCells(row.cells, row.tone)}</TableRow>
          ))}
        </TableBody>
        {block.footer ? (
          <TableFooter>
            <TableRow>{renderCells(block.footer)}</TableRow>
          </TableFooter>
        ) : null}
      </Table>
      {query.trim() !== "" ? (
        <CardDescription>
          {gt("{shown} of {total} rows", { shown: rows.length, total: block.rows.length })}
        </CardDescription>
      ) : null}
    </Card>
  );
}

export function UiWidgetView({ widget }: { widget: UiWidget }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {widget.blocks.map((block, index) =>
        block.type === "cards" ? (
          // oxlint-disable-next-line react/no-array-index-key -- a finished result never reorders
          <Cards key={index} block={block} />
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- a finished result never reorders
          <SortableTable key={index} block={block} />
        ),
      )}
    </div>
  );
}
