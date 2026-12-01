import { OrchestratorMcpFailure, UI_WIDGET_MAX_BYTES, type UiWidget } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as McpToolAccess from "../../McpToolAccess.ts";
import { UiToolkit } from "./tools.ts";

const encoder = new TextEncoder();

const widgetProblem = (widget: UiWidget): string | undefined => {
  for (const block of widget.blocks) {
    if (block.type !== "table") continue;
    const width = block.columns.length;
    const uneven =
      block.rows.some((row) => row.cells.length !== width) ||
      (block.footer !== undefined && block.footer.length !== width);
    if (uneven) return `Every row and the footer need exactly ${width} cells, one per column.`;
  }
  return encoder.encode(JSON.stringify(widget)).byteLength > UI_WIDGET_MAX_BYTES
    ? `The data is over ${UI_WIDGET_MAX_BYTES} bytes. Show fewer rows or shorter text.`
    : undefined;
};

const handlers = {
  ui_render: McpToolAccess.actsAsCaller((input) => {
    const problem = widgetProblem(input);
    return problem === undefined
      ? Effect.succeed({
          uiWidget: { blocks: input.blocks },
          message: "Shown to the user above your reply. Don't repeat the data.",
        })
      : Effect.fail(new OrchestratorMcpFailure({ code: "invalid_request", message: problem }));
  }),
} satisfies McpToolAccess.Handlers<typeof UiToolkit.tools>;

export const layer = McpToolAccess.toLayer(UiToolkit, handlers);
