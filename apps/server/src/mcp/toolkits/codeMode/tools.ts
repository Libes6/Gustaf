import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const CodeModeDiscoverToolEntry = Schema.Struct({
  toolId: Schema.String,
  server: Schema.String,
  name: Schema.String,
  description: Schema.String,
  readOnly: Schema.Literal(true),
  inputSchema: Schema.Record(Schema.String, Schema.Unknown),
});
export type CodeModeDiscoverToolEntry = typeof CodeModeDiscoverToolEntry.Type;

export const CodeModeDiscoverResult = Schema.Struct({
  tools: Schema.Array(CodeModeDiscoverToolEntry),
  totalMatched: Schema.Int,
  truncated: Schema.Boolean,
});
export type CodeModeDiscoverResult = typeof CodeModeDiscoverResult.Type;

export const CodeModeOperationStatus = Schema.Literals(["ok", "denied", "truncated", "failed"]);
export type CodeModeOperationStatus = typeof CodeModeOperationStatus.Type;

export const CodeModeOperationOutcome = Schema.Struct({
  toolId: Schema.String,
  status: CodeModeOperationStatus,
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  truncated: Schema.optional(Schema.Boolean),
});
export type CodeModeOperationOutcome = typeof CodeModeOperationOutcome.Type;

export const CodeModeExecuteSummary = Schema.Struct({
  totalCalls: Schema.Int,
  succeeded: Schema.Int,
  denied: Schema.Int,
  truncated: Schema.Int,
  failed: Schema.Int,
  outcomesTruncated: Schema.Boolean,
});
export type CodeModeExecuteSummary = typeof CodeModeExecuteSummary.Type;

export const CodeModeExecuteError = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
});
export type CodeModeExecuteError = typeof CodeModeExecuteError.Type;

export const CodeModeExecuteResult = Schema.Struct({
  ok: Schema.Boolean,
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(CodeModeExecuteError),
  operations: Schema.Array(CodeModeOperationOutcome),
  summary: CodeModeExecuteSummary,
});
export type CodeModeExecuteResult = typeof CodeModeExecuteResult.Type;

const dependencies = [McpInvocationContext.McpInvocationContext];

const McpDiscoverTool = Tool.make("mcp_discover", {
  description:
    "Discover read-only tools available on Code Mode MCP servers (such as GitHub) for this thread. Search by keyword or server id before calling mcp_execute.",
  parameters: Schema.Struct({
    query: Schema.optional(
      Schema.String.check(Schema.isMaxLength(200)).annotate({
        description: "Optional keyword filter across tool name, description, and server id.",
      }),
    ),
    server: Schema.optional(
      Schema.String.check(Schema.isMaxLength(120)).annotate({
        description: "Optional configured MCP server id to narrow results.",
      }),
    ),
    limit: Schema.optional(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)).annotate({
        description: "Max tools to return (1-50).",
      }),
    ),
  }),
  success: CodeModeDiscoverResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Discover Code Mode MCP tools")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutCodeMode);

const McpExecuteTool = Tool.make("mcp_execute", {
  description:
    "Run a sandboxed async JS function `async (call) => { ... }` that calls read-only Code Mode MCP tools via `await call(toolId, args)` and returns a compact JSON summary (never raw logs). Always inspect the returned `operations` and `summary`: they report authoritative denied, truncated, or failed tool calls even if your script caught an error.",
  parameters: Schema.Struct({
    code: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(32_768)).annotate({
      description:
        "Async JS function expression receiving `call(toolId, args)`, e.g. `async (call) => { const pr = await call('github:pull_request_read', { ... }); return { sha: pr.head.sha }; }`.",
    }),
  }),
  success: CodeModeExecuteResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Execute Code Mode MCP script")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutCodeMode);

export const CodeModeToolkit = Toolkit.make(McpDiscoverTool, McpExecuteTool);
