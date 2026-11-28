import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  McpServerId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type McpServerConfig,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";
import { McpSchema, McpServer } from "effect/ai";

import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import { McpUserServers } from "../mcpServers/McpUserServers.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

const GITHUB_SERVER_ID = McpServerId.make("github");
const PROJECT_ID = ProjectId.make("project:ci-demo");
const THREAD_ID = ThreadId.make("thread:ci-demo");
const PROVIDER_INSTANCE_ID = ProviderInstanceId.make("codex");

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "code-mode-integration", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "code-mode-integration", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const githubServerConfig: McpServerConfig = {
  transport: {
    type: "http",
    url: "https://api.githubcopilot.com/mcp/",
    headers: {},
  },
  enabled: true,
  codeMode: true,
  providers: [ProviderDriverKind.make("codex")],
};

const threadScope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("env-ci-demo"),
  requestNamespace: "session-ci-demo",
  thread: {
    threadId: THREAD_ID,
    providerSessionId: "session-ci-demo",
    providerInstanceId: PROVIDER_INSTANCE_ID,
  },
  client: undefined,
  capabilities: new Set(["pull-requests"]),
  issuedAt: 1,
  codeMode: true,
};

function makeFakeGitHubHttpClient() {
  return HttpClient.make((request) =>
    Effect.sync(() => {
      const bodyText =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}";
      const rpc = JSON.parse(bodyText) as {
        id?: number;
        method?: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };

      const jsonRpc = (result: unknown) =>
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id ?? 1, result }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );

      if (rpc.method === "initialize") {
        return jsonRpc({
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "github-mcp", version: "1.0.0" },
        });
      }

      if (rpc.method === "notifications/initialized") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 202 }));
      }

      if (rpc.method === "tools/list") {
        return jsonRpc({
          tools: [
            {
              name: "actions_list",
              description: "List GitHub Actions workflows, runs, and jobs.",
              annotations: { readOnlyHint: true, destructiveHint: false },
              inputSchema: {
                type: "object",
                properties: {
                  method: { type: "string" },
                  owner: { type: "string" },
                  repo: { type: "string" },
                  run_id: { type: "number" },
                },
                required: ["method", "owner", "repo"],
              },
            },
            {
              name: "get_job_logs",
              description: "Fetch logs for a failed CI job.",
              annotations: { readOnlyHint: true, destructiveHint: false },
              inputSchema: {
                type: "object",
                properties: {
                  owner: { type: "string" },
                  repo: { type: "string" },
                  job_id: { type: "number" },
                },
                required: ["owner", "repo", "job_id"],
              },
            },
            {
              name: "create_issue",
              description: "Create a new GitHub issue.",
              annotations: { readOnlyHint: false, destructiveHint: true },
              inputSchema: {
                type: "object",
                properties: { title: { type: "string" } },
              },
            },
          ],
        });
      }

      if (rpc.method === "tools/call") {
        const name = rpc.params?.name;
        const args = rpc.params?.arguments ?? {};
        if (name === "actions_list" && args.method === "list_workflow_runs") {
          return jsonRpc({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  workflow_runs: [
                    { id: 9001, name: "CI", status: "completed", conclusion: "failure" },
                  ],
                }),
              },
            ],
          });
        }
        if (name === "actions_list" && args.method === "list_workflow_jobs") {
          return jsonRpc({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  jobs: [
                    { id: 77, name: "Test Server 3", conclusion: "failure" },
                    { id: 78, name: "Lint", conclusion: "success" },
                  ],
                }),
              },
            ],
          });
        }
        if (name === "get_job_logs") {
          return jsonRpc({
            content: [
              {
                type: "text",
                text: "FAIL src/auth/EnvironmentAuth.test.ts\nTypeError: request.modify is not a function",
              },
            ],
          });
        }
      }

      return jsonRpc({ isError: true, content: [{ type: "text", text: "Unknown method" }] });
    }),
  );
}

const layerTest = McpHttpServer.layerCodeModeToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(
    Layer.mergeAll(
      McpToolAccessTestkit.liveThreadsLayer,
      ServerSettings.layerTest({
        mcpServers: { [GITHUB_SERVER_ID]: githubServerConfig },
      }),
      Layer.mock(ProjectionStoreV2)({
        getThreadShell: () =>
          Effect.succeed({
            id: THREAD_ID,
            projectId: PROJECT_ID,
          } as never),
      }),
      Layer.mock(ProviderInstanceRegistry)({
        getInstance: () =>
          Effect.succeed({
            id: PROVIDER_INSTANCE_ID,
            driverKind: "codex",
          } as never),
      }),
      Layer.mock(McpUserServers)({
        resolveServer: () =>
          Effect.succeed({
            id: GITHUB_SERVER_ID,
            type: "http",
            url: "https://api.githubcopilot.com/mcp/",
            headers: { Authorization: "Bearer test-token" },
          }),
      }),
      Layer.succeed(HttpClient.HttpClient, makeFakeGitHubHttpClient()),
    ),
  ),
);

describe("Code Mode end-to-end CI triage", () => {
  it.effect("discovers only read-only GitHub tools and executes the full 'did CI fail?' flow", () =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer;

      const discovered = yield* server.callTool({
        name: "mcp_discover",
        arguments: { query: "workflow" },
      });
      assert.isFalse(discovered.isError);
      const discoverPayload = discovered.structuredContent as {
        tools: Array<{ toolId: string; readOnly: boolean }>;
      };
      assert.deepEqual(
        discoverPayload.tools.map((t) => t.toolId),
        ["github:actions_list"],
      );

      const executed = yield* server.callTool({
        name: "mcp_execute",
        arguments: {
          code: `async (call) => {
            const runs = await call("github:actions_list", { method: "list_workflow_runs", owner: "Libes6", repo: "Gustaf" });
            const failedRun = runs.workflow_runs.find((r) => r.conclusion === "failure");
            const jobs = await call("github:actions_list", { method: "list_workflow_jobs", owner: "Libes6", repo: "Gustaf", run_id: failedRun.id });
            const failedJob = jobs.jobs.find((j) => j.conclusion === "failure");
            const logs = await call("github:get_job_logs", { owner: "Libes6", repo: "Gustaf", job_id: failedJob.id });
            let blocked = false;
            try {
              await call("github:create_issue", { title: "nope" });
            } catch {
              blocked = true;
            }
            return {
              failedRunId: failedRun.id,
              failedJob: failedJob.name,
              firstErrorLine: String(logs).split("\\n").at(-1),
              blockedMutatingCall: blocked,
            };
          }`,
        },
      });
      assert.isFalse(executed.isError);
      const payload = executed.structuredContent as {
        ok: boolean;
        result: {
          failedRunId: number;
          failedJob: string;
          firstErrorLine: string;
          blockedMutatingCall: boolean;
        };
        summary: {
          totalCalls: number;
          succeeded: number;
          denied: number;
        };
      };
      assert.isTrue(payload.ok);
      assert.deepEqual(payload.result, {
        failedRunId: 9001,
        failedJob: "Test Server 3",
        firstErrorLine: "TypeError: request.modify is not a function",
        blockedMutatingCall: true,
      });
      assert.equal(payload.summary.totalCalls, 4);
      assert.equal(payload.summary.succeeded, 3);
      assert.equal(payload.summary.denied, 1);
    }).pipe(
      Effect.provideService(McpSchema.McpServerClient, mcpClient),
      Effect.provideService(McpInvocationContext.McpInvocationContext, threadScope),
      Effect.provide(layerTest),
    ),
  );
});
