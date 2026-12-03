import {
  BackgroundActivityProfile,
  BackgroundActivityProfileSelection,
  ExecutionEnvironmentDescriptor,
  McpServerId,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  ProjectId,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as ServerConfig from "../../../config.ts";
import * as TraceDiagnostics from "../../../diagnostics/TraceDiagnostics.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { hiddenFromSubagentsTool } from "../hiddenFromSubagentsTool.ts";

const PreferenceFields = {
  defaultThreadEnvMode: ServerSettings.fields.defaultThreadEnvMode,
  newWorktreesStartFromOrigin: ServerSettings.fields.newWorktreesStartFromOrigin,
  enableProviderUpdateChecks: ServerSettings.fields.enableProviderUpdateChecks,
  backgroundActivity: Schema.Struct({ profile: BackgroundActivityProfileSelection }),
  sourceControlWritingStyle: Schema.Struct({
    mode: Schema.String,
    followChangeRequestTemplates: Schema.Boolean,
    customInstructions: Schema.String,
    truncated: Schema.Boolean,
  }),
};
const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ServerEnvironment.ServerEnvironment,
    Settings.ServerSettingsService,
    ThreadCommandExecutor.ThreadCommandExecutor,
  ],
};
const EnvironmentReadTool = Tool.make("t3_environment_read", {
  ...shared,
  description:
    "Read this server's identity and preferences. Providers and models: `orchestrator_capabilities`.",
  parameters: Schema.Struct({ environmentId: OrchestratorMcpEnvironmentTarget }),
  success: Schema.Struct({
    environmentId: ExecutionEnvironmentDescriptor.fields.environmentId,
    label: Schema.String,
    serverVersion: Schema.String,
    platform: ExecutionEnvironmentDescriptor.fields.platform,
    preferences: Schema.Struct(PreferenceFields),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const EnvironmentPreferencesTool = Tool.make("t3_environment_preferences_update", {
  ...shared,
  description:
    "Update environment-wide preferences. Live full-access or default caller thread only. Omitted fields are unchanged; `customInstructions: ''` clears it.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    defaultThreadEnvMode: ServerSettingsPatch.fields.defaultThreadEnvMode,
    newWorktreesStartFromOrigin: ServerSettingsPatch.fields.newWorktreesStartFromOrigin,
    enableProviderUpdateChecks: ServerSettingsPatch.fields.enableProviderUpdateChecks,
    backgroundActivity: Schema.optionalKey(Schema.Struct({ profile: BackgroundActivityProfile })),
    sourceControlWritingStyle: ServerSettingsPatch.fields.sourceControlWritingStyle,
  }),
  success: Schema.Struct(PreferenceFields),
}).annotate(Tool.Destructive, true);
const EnvironmentErrorsReadTool = Tool.make("t3_environment_errors_read", {
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ServerEnvironment.ServerEnvironment,
    ServerConfig.ServerConfig,
    TraceDiagnostics.TraceDiagnostics,
  ],
  description:
    "Read recent app crashes (route, stack; minified in releases) and failing operations on this server, newest first.",
  parameters: Schema.Struct({ environmentId: OrchestratorMcpEnvironmentTarget }),
  success: Schema.Struct({
    clientCrashes: Schema.Array(
      Schema.Struct({
        at: Schema.String,
        kind: Schema.String,
        route: Schema.NullOr(Schema.String),
        message: Schema.String,
        stack: Schema.NullOr(Schema.String),
        surface: Schema.NullOr(Schema.String),
        appVersion: Schema.NullOr(Schema.String),
      }),
    ),
    serverFailures: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        cause: Schema.String,
        count: Schema.Number,
        lastSeenAt: Schema.String,
      }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const McpServerRow = Schema.Struct({
  id: McpServerId,
  name: Schema.NullOr(Schema.String),
  transport: Schema.Literals(["stdio", "http"]),
  host: Schema.NullOr(Schema.String).annotate({
    description: "An http server's host; never its credentials.",
  }),
  enabled: Schema.Boolean.annotate({ description: "The server's own switch for every project." }),
  projectEnabled: Schema.NullOr(Schema.Boolean).annotate({
    description: "The project's switch for it; null inherits `enabled`.",
  }),
  effective: Schema.Boolean,
});
const McpServersReadTool = Tool.make("t3_mcp_servers_read", {
  ...shared,
  description:
    "List the MCP servers configured on this environment and, with `projectId`, whether each is on for that project. Never returns credentials.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optionalKey(ProjectId),
  }),
  success: Schema.Struct({ servers: Schema.Array(McpServerRow) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const McpServerSwitchTool = Tool.make("t3_mcp_server_switch", {
  ...shared,
  description:
    "Turn a configured MCP server on or off for one project, or `null` to inherit the server's own switch. Takes effect in threads that start afterwards. Adding servers: ask the user to use Settings.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
    serverId: McpServerId,
    enabled: Schema.NullOr(Schema.Boolean),
  }),
  success: McpServerRow,
}).annotate(Tool.Destructive, true);
export const EnvironmentToolkit = Toolkit.make(
  hiddenFromSubagentsTool(EnvironmentReadTool),
  hiddenFromSubagentsTool(EnvironmentPreferencesTool),
  hiddenFromSubagentsTool(EnvironmentErrorsReadTool),
  hiddenFromSubagentsTool(McpServersReadTool),
  hiddenFromSubagentsTool(McpServerSwitchTool),
);
