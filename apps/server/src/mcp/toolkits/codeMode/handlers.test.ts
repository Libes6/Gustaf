import { assert, expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";

import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import {
  type CodeModeBrokerPort,
  type CodeModeExecuteFn,
  makeCodeModeHandlers,
} from "./handlers.ts";
import { CodeModeToolkit } from "./tools.ts";

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "code-mode-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "code-mode-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const threadScope = (codeMode = true): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("env-code-mode"),
  requestNamespace: "session-code-mode",
  thread: {
    threadId: ThreadId.make("thread-code-mode"),
    providerSessionId: "session-code-mode",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["pull-requests"]),
  issuedAt: 1,
  codeMode,
});

const outsideClientScope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("env-code-mode"),
  requestNamespace: "client-code-mode",
  thread: undefined,
  client: {
    sessionId: "client-session-1",
    label: "Outside Client",
    access: "read-only",
  },
  capabilities: new Set(),
  issuedAt: 1,
  codeMode: true,
};

const makeServerLayer = (broker: CodeModeBrokerPort, executeCode: CodeModeExecuteFn) =>
  McpHttpServer.toolkitRegistration(
    CodeModeToolkit,
    McpToolAccess.toLayer(CodeModeToolkit, makeCodeModeHandlers({ broker, executeCode })),
  ).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
  );

const invoke = (
  mcp: McpServer.McpServer["Service"],
  name: string,
  args: Record<string, unknown>,
  scope = threadScope(),
) =>
  mcp
    .callTool({ name, arguments: args })
    .pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    );

it.effect("mcp_discover forwards real thread scope and rejects outside clients", () =>
  Effect.gen(function* () {
    const seenThreadIds: Array<string> = [];
    const broker: CodeModeBrokerPort = {
      discover: (input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          seenThreadIds.push(scope.thread?.threadId ?? "none");
          return {
            tools: [
              {
                toolId: "github:list_workflow_runs",
                server: input.server ?? "github",
                name: "list_workflow_runs",
                description: "List workflow runs",
                readOnly: true as const,
                inputSchema: { type: "object" },
              },
            ],
            totalMatched: 1,
            truncated: false,
          };
        }),
      call: () => Effect.succeed(null),
    };
    const mcp = yield* McpServer.McpServer.pipe(
      Effect.provide(makeServerLayer(broker, async () => null)),
    );

    const ok = yield* invoke(mcp, "mcp_discover", { query: "workflow", limit: 10 });
    assert.isFalse(ok.isError);
    assert.deepEqual(seenThreadIds, ["thread-code-mode"]);

    const deniedOutside = yield* Effect.flip(
      invoke(mcp, "mcp_discover", { query: "workflow" }, outsideClientScope),
    );
    expect(deniedOutside).toMatchObject({ _tag: "InvalidParams" });

    const deniedNoCodeMode = yield* Effect.flip(
      invoke(mcp, "mcp_discover", { query: "workflow" }, threadScope(false)),
    );
    expect(deniedNoCodeMode).toMatchObject({ _tag: "InvalidParams" });
    assert.deepEqual(seenThreadIds, ["thread-code-mode"]);
  }),
);

it.effect(
  "mcp_execute keeps trustworthy denied and truncated outcomes even when the script catches errors and returns empty data",
  () =>
    Effect.gen(function* () {
      const seenScopes: Array<string> = [];
      const broker: CodeModeBrokerPort = {
        discover: () => Effect.succeed({ tools: [], totalMatched: 0, truncated: false }),
        call: ({ toolId }) =>
          Effect.gen(function* () {
            const scope = yield* McpInvocationContext.McpInvocationContext;
            seenScopes.push(`${scope.thread?.threadId}:${toolId}`);
            if (toolId === "github:get_job_logs") {
              return yield* Effect.fail({
                reason: "forbidden",
                status: 403,
                message: "HTTP 403 Forbidden: actions:read missing\nraw multi-line log body",
              });
            }
            if (toolId === "github:get_check_run") {
              return {
                value: { conclusion: "failure", annotations: [] },
                truncated: true,
                truncationMessage: "Response clipped to 64 KB\nextra raw lines",
              };
            }
            return { jobs: [{ id: 7890, name: "security-scan" }] };
          }),
      };

      const executeCode: CodeModeExecuteFn = async ({ call }) => {
        const jobs = await call("github:list_workflow_jobs", { run_id: 8800412 });
        const check = await call("github:get_check_run", { check_run_id: 7890 });
        try {
          await call("github:get_job_logs", { job_id: 7890 });
        } catch {
          // Script swallows the 403 and returns an empty error list.
        }
        return { jobs, check, logErrors: [] };
      };

      const mcp = yield* McpServer.McpServer.pipe(
        Effect.provide(makeServerLayer(broker, executeCode)),
      );
      const response = yield* invoke(mcp, "mcp_execute", { code: "async (call) => ({})" });

      assert.isFalse(response.isError);
      const body = response.structuredContent as {
        readonly ok: boolean;
        readonly result: { readonly logErrors: ReadonlyArray<unknown> };
        readonly operations: ReadonlyArray<{
          readonly toolId: string;
          readonly status: string;
          readonly code?: string;
          readonly message?: string;
          readonly truncated?: boolean;
        }>;
        readonly summary: {
          readonly totalCalls: number;
          readonly succeeded: number;
          readonly denied: number;
          readonly truncated: number;
          readonly failed: number;
          readonly outcomesTruncated: boolean;
        };
      };
      assert.isTrue(body.ok);
      assert.deepEqual(body.result.logErrors, []);
      assert.deepEqual(body.summary, {
        totalCalls: 3,
        succeeded: 1,
        denied: 1,
        truncated: 1,
        failed: 0,
        outcomesTruncated: false,
      });
      assert.deepEqual(body.operations, [
        { toolId: "github:list_workflow_jobs", status: "ok" },
        {
          toolId: "github:get_check_run",
          status: "truncated",
          code: "response_truncated",
          truncated: true,
          message: "Response clipped to 64 KB",
        },
        {
          toolId: "github:get_job_logs",
          status: "denied",
          code: "forbidden",
          message: "HTTP 403 Forbidden: actions:read missing",
        },
      ]);
      assert.deepEqual(seenScopes, [
        "thread-code-mode:github:list_workflow_jobs",
        "thread-code-mode:github:get_check_run",
        "thread-code-mode:github:get_job_logs",
      ]);
    }),
);

it.effect(
  "mcp_execute preserves prior outcomes when the script throws and aborts signal on interruption",
  () =>
    Effect.gen(function* () {
      const broker: CodeModeBrokerPort = {
        discover: () => Effect.succeed({ tools: [], totalMatched: 0, truncated: false }),
        call: () => Effect.fail({ reason: "disabled-tool", message: "Tool is disabled." }),
      };
      const throwingExecute: CodeModeExecuteFn = async ({ call }) => {
        await call("github:get_job_logs", { job_id: 1 });
        return null;
      };
      const mcp = yield* McpServer.McpServer.pipe(
        Effect.provide(makeServerLayer(broker, throwingExecute)),
      );
      const failed = yield* invoke(mcp, "mcp_execute", {
        code: "async (call) => await call('github:get_job_logs')",
      });

      assert.isFalse(failed.isError);
      const body = failed.structuredContent as {
        readonly ok: boolean;
        readonly error?: { readonly code: string; readonly message: string };
        readonly summary: { readonly denied: number };
      };
      assert.isFalse(body.ok);
      assert.equal(body.error?.code, "disabled-tool");
      assert.equal(body.summary.denied, 1);

      const started = Promise.withResolvers<void>();
      const aborted = Promise.withResolvers<void>();
      const hangingExecute: CodeModeExecuteFn = ({ signal }) =>
        new Promise((_resolve, reject) => {
          started.resolve();
          signal?.addEventListener(
            "abort",
            () => {
              aborted.resolve();
              reject(new Error("aborted"));
            },
            { once: true },
          );
        });
      const hangingMcp = yield* McpServer.McpServer.pipe(
        Effect.provide(makeServerLayer(broker, hangingExecute)),
      );
      const fiber = yield* invoke(hangingMcp, "mcp_execute", {
        code: "async () => new Promise(() => {})",
      }).pipe(Effect.forkChild);
      yield* Effect.promise(() => started.promise);
      yield* Fiber.interrupt(fiber);
      yield* Effect.promise(() => aborted.promise);
    }),
);
