import * as Schema from "effect/Schema";

// A widget travels inside a tool result, whose metadata clients keep only up to 8 KiB.
export const UI_WIDGET_MAX_BYTES = 8_000;

const Text = Schema.String.check(Schema.isMaxLength(500));
const Tone = Schema.Literals(["muted", "success", "warning", "danger"]);

const Cell = Schema.Union([
  Text,
  Schema.Finite,
  Schema.Struct({ text: Text, sort: Schema.Finite }),
]);

const TableBlock = Schema.Struct({
  type: Schema.Literal("table"),
  title: Schema.optionalKey(Text),
  description: Schema.optionalKey(Text),
  columns: Schema.Array(
    Schema.Struct({
      label: Text,
      align: Schema.optionalKey(Schema.Literals(["left", "right"])),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  rows: Schema.Array(
    Schema.Struct({ cells: Schema.Array(Cell), tone: Schema.optionalKey(Tone) }),
  ).check(Schema.isMaxLength(100)),
  footer: Schema.optionalKey(Schema.Array(Cell)),
});

const CardsBlock = Schema.Struct({
  type: Schema.Literal("cards"),
  title: Schema.optionalKey(Text),
  items: Schema.Array(
    Schema.Struct({
      label: Text,
      value: Text,
      detail: Schema.optionalKey(Text),
      tone: Schema.optionalKey(Tone),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});

export const UiWidget = Schema.Struct({
  blocks: Schema.Array(Schema.Union([CardsBlock, TableBlock])).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(6),
  ),
});
export type UiWidget = typeof UiWidget.Type;
export type UiWidgetBlock = UiWidget["blocks"][number];
export type UiWidgetCell = typeof Cell.Type;
