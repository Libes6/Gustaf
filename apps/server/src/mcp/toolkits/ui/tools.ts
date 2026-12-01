import { OrchestratorMcpFailure, UiWidget } from "@t3tools/contracts";
import { UI_RENDER_TOOL_NAME } from "@t3tools/shared/toolOutput";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// It affects only the caller's thread, so read-only sandboxes and plan mode may use it.
const UiRenderTool = Tool.make(UI_RENDER_TOOL_NAME, {
  description:
    "Show data in this thread as native cards and sortable tables, above your final reply. Use it instead of a Markdown table for records, totals and comparisons. Put headline numbers in a cards block and rows in a table block, each with a short title; keep totals in `footer`, not rows. A cell is a string, a number, or {text, sort} when the text would sort wrongly, such as dates. Don't repeat the data in your reply.",
  parameters: UiWidget,
  success: Schema.Struct({ uiWidget: UiWidget, message: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Show cards and tables")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients)
  // Claude Code defers MCP tools behind ToolSearch, and a deferred tool loses to a Markdown table.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

export const UiToolkit = Toolkit.make(UiRenderTool);
