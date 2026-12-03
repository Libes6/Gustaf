import { McpServerId, OrchestratorMcpFailure, SecretRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as ManagedPolicy from "../../../policy/ManagedPolicy.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { hiddenFromSubagentsTool } from "../hiddenFromSubagentsTool.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ThreadCommandExecutor.ThreadCommandExecutor,
    ServerSettings.ServerSettingsService,
    ManagedPolicy.ManagedPolicy,
    SecretRequests.SecretRequests,
  ],
};

const McpServerAddTool = Tool.make("t3_mcp_server_add", {
  ...shared,
  description:
    "Add an MCP server to settings, turned off, only when the user asks. It runs nothing until they switch it on in Settings, MCP. Give `command` (stdio) or `url` (http). Credentials never go in `args` or `values`: ask with `request_secret`, one card per value, and pass each `secretRef` in `secrets`. Live full-access or default caller thread only.",
  parameters: Schema.Struct({
    name: Schema.String,
    command: Schema.optionalKey(Schema.String),
    args: Schema.optionalKey(Schema.Array(Schema.String)),
    url: Schema.optionalKey(Schema.String),
    values: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotate({
      description: "Env vars for `command`, headers for `url`. Not credentials.",
    }),
    secrets: Schema.optionalKey(Schema.Record(Schema.String, SecretRef)).annotate({
      description: "Credentials, keyed like `values`.",
    }),
    requiresSignIn: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({
    id: McpServerId,
    enabled: Schema.Literal(false),
    note: Schema.String,
  }),
}).annotate(Tool.Destructive, false);

export const McpServersToolkit = Toolkit.make(hiddenFromSubagentsTool(McpServerAddTool));
