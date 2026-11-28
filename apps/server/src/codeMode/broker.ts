// @effect-diagnostics globalJsonInEffect:off
import {
  isGitHubHttpMcpUrl,
  isMcpCodeModeActive,
  McpServerId,
  type McpServerConfig,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as JsonSchema from "effect/JsonSchema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";
import * as HttpClient from "effect/http/HttpClient";
import { McpInvocationContext } from "../mcp/McpInvocationContext.ts";
import type { CodeModeBrokerPort } from "../mcp/toolkits/codeMode/handlers.ts";
import type { CodeModeDiscoverToolEntry } from "../mcp/toolkits/codeMode/tools.ts";
import { connectHttpMcp, type McpHttpToolDefinition } from "../mcpServers/McpHttpClient.ts";
import { McpUserServers } from "../mcpServers/McpUserServers.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ServerSettingsService } from "../serverSettings.ts";

const methods: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "pull_request_read",
    [
      "get",
      "get_diff",
      "get_files",
      "get_status",
      "get_check_runs",
      "get_reviews",
      "get_comments",
      "get_review_comments",
    ],
  ],
  ["actions_list", ["list_workflows", "list_workflow_runs", "list_workflow_jobs"]],
  ["actions_get", ["get_workflow", "get_workflow_run", "get_job", "get_workflow_run_usage"]],
  ["get_job_logs", []],
  ["list_workflow_runs", []],
  ["list_workflow_jobs", []],
  ["get_workflow_run", []],
  ["get_workflow_run_logs", []],
  ["list_pull_requests", []],
]);

const MUTATING_TOOL_NAME_RE =
  /(?:^|[_-])(create|update|delete|remove|edit|add|set|post|put|patch|write|move|transition|close|reopen|assign|unassign|comment|log_work|add_worklog|bulk|merge|submit|approve|reject|trigger|cancel|rerun|send)(?:$|[_-])/i;

const record = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const isServerId = Schema.is(McpServerId);
const isGitHubServer = (server: McpServerConfig) =>
  server.transport.type === "http" && isGitHubHttpMcpUrl(server.transport.url);
const error = (reason: string, message: string) => Object.assign(new Error(message), { reason });
const denied = () => error("denied", "This MCP operation is unavailable for this thread.");
const parseJsonOrText = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
const available = (tool: McpHttpToolDefinition, server: McpServerConfig) => {
  if (
    server.disabledTools?.includes(tool.name) ||
    tool.annotations?.destructiveHint === true ||
    tool.annotations?.readOnlyHint === false ||
    !record(tool.inputSchema)
  ) {
    return false;
  }
  if (isGitHubServer(server)) {
    return methods.has(tool.name);
  }
  if (tool.annotations?.readOnlyHint === true) {
    return true;
  }
  return !MUTATING_TOOL_NAME_RE.test(tool.name);
};

/**
 * @effect-expect-leaking McpInvocationContext
 */
export class CodeModeBroker extends Context.Service<CodeModeBroker, CodeModeBrokerPort>()(
  "t3/codeMode/broker/CodeModeBroker",
) {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStoreV2;
  const registry = yield* ProviderInstanceRegistry;
  const settings = yield* ServerSettingsService;
  const servers = yield* McpUserServers;
  const http = yield* HttpClient.HttpClient;

  const allowedServers = Effect.fn("CodeModeBroker.allowedServers")(function* () {
    const scope = yield* McpInvocationContext;
    if (!scope.codeMode || !scope.thread || scope.client) return yield* Effect.fail(denied());
    const thread = yield* projections.getThreadShell(scope.thread.threadId);
    const provider = yield* registry.getInstance(scope.thread.providerInstanceId);
    if (!thread || !provider) return yield* Effect.fail(denied());
    const current = yield* settings.getSettings;
    const overrides = current.projectSettingsOverrides[thread.projectId]?.mcpServers;
    return Object.entries(current.mcpServers).flatMap(([id, config]) =>
      isServerId(id) &&
      isMcpCodeModeActive(config) &&
      (overrides?.[id]?.enabled ?? config.enabled) &&
      (config.providers?.includes(provider.driverKind) ?? true)
        ? [{ id, config }]
        : [],
    );
  });

  const connect = Effect.fn("CodeModeBroker.connect")(function* (
    id: McpServerId,
    config: McpServerConfig,
  ) {
    // Only HTTP connections are eligible, so resolveServer never uses the working directory.
    const resolved = yield* servers.resolveServer({ id, server: config, cwd: "." });
    if ("unusable" in resolved || resolved.type !== "http") return yield* Effect.fail(denied());
    const connection = yield* connectHttpMcp({
      url: resolved.url,
      headers: resolved.headers ?? {},
      maxResponseBytes: 512 * 1024,
    }).pipe(Effect.provideService(HttpClient.HttpClient, http));
    yield* connection.initialize;
    return connection;
  });

  const discover: CodeModeBrokerPort["discover"] = Effect.fn("CodeModeBroker.discover")(function* (
    input,
  ) {
    const allowed = yield* allowedServers();
    const tools: CodeModeDiscoverToolEntry[] = [];
    let totalMatched = 0;
    let bytes = 0;
    const query = input.query?.trim().toLowerCase() ?? "";
    for (const { id, config } of allowed) {
      if (input.server && input.server !== id) continue;
      const listed = yield* Effect.scoped(
        connect(id, config).pipe(Effect.flatMap((c) => c.listTools)),
      );
      for (const tool of listed) {
        if (!available(tool, config) || !record(tool.inputSchema)) continue;
        const description = tool.description?.slice(0, 512) ?? "";
        if (!`${id} ${tool.name} ${description}`.toLowerCase().includes(query)) continue;
        totalMatched++;
        const entry = {
          toolId: `${id}:${tool.name}`,
          server: id,
          name: tool.name,
          description,
          inputSchema: tool.inputSchema,
          readOnly: true as const,
        };
        const size = Buffer.byteLength(JSON.stringify(entry));
        if (tools.length < (input.limit ?? 10) && bytes + size <= 48 * 1024) {
          tools.push(entry);
          bytes += size;
        }
      }
    }
    return { tools, totalMatched, truncated: tools.length < totalMatched };
  }, Effect.timeout("30 seconds"));

  const call: CodeModeBrokerPort["call"] = Effect.fn("CodeModeBroker.call")(
    function* (input) {
      const allowed = yield* allowedServers();
      const [id, name, ...rest] = input.toolId.split(":");
      const server = allowed.find((s) => s.id === id);
      if (!server || !name || rest.length || server.config.disabledTools?.includes(name))
        return yield* Effect.fail(denied());
      const github = isGitHubServer(server.config);
      const variants = github ? methods.get(name) : undefined;
      if (github && !variants) return yield* Effect.fail(denied());
      const args = input.args === undefined ? {} : input.args;
      if (!record(args) || Buffer.byteLength(JSON.stringify(args)) > 32 * 1024)
        return yield* Effect.fail(error("invalid-input", "Invalid MCP tool arguments."));
      if (
        variants &&
        variants.length > 0 &&
        (typeof args.method !== "string" || !variants.includes(args.method))
      )
        return yield* Effect.fail(denied());
      if (input.signal?.aborted) return yield* Effect.fail(error("aborted", "Call cancelled."));
      const connection = yield* connect(server.id, server.config);
      const tool = (yield* connection.listTools).find(
        (t) => t.name === name && available(t, server.config),
      );
      if (!tool || !record(tool.inputSchema)) return yield* Effect.fail(denied());
      const schema = tool.inputSchema;
      const valid = yield* Effect.try({
        try: () =>
          Schema.is(
            SchemaRepresentation.fromJsonSchemaDocument(JsonSchema.fromSchemaDraft2020_12(schema)),
          )(args),
        catch: () => error("invalid-schema", "Unsupported MCP tool schema."),
      }).pipe(
        // Third-party HTTP MCP servers sometimes emit Draft-07 schemas that cannot convert cleanly;
        // keep strict schema rejection for GitHub and let non-GitHub servers validate server-side.
        Effect.catchIf(
          () => !github,
          () => Effect.succeed(true),
        ),
      );
      if (!valid)
        return yield* Effect.fail(
          error("invalid-input", "Arguments do not match the MCP tool schema."),
        );
      const result = yield* connection.callTool(name, args);
      const item = result.content[0];
      const text =
        result.content.length === 1 &&
        record(item) &&
        item.type === "text" &&
        typeof item.text === "string"
          ? item.text
          : undefined;
      if (result.isError) {
        if (/\b(?:403|401|forbidden|unauthorized)\b/i.test(text ?? ""))
          return yield* Effect.fail(denied());
        return yield* Effect.fail(error("tool-error", "MCP server reported a tool error."));
      }
      let value: unknown = result.structuredContent ?? result.content;
      if (result.structuredContent === undefined && text !== undefined) {
        value = parseJsonOrText(text);
      }
      return { value, truncated: record(value) && value.truncated === true };
    },
    Effect.scoped,
    Effect.timeout("30 seconds"),
  );
  return CodeModeBroker.of({ discover, call });
});

export const layer = Layer.effect(CodeModeBroker, make);
