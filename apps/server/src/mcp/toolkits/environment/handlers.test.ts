import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  McpServerId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../../config.ts";
import * as TraceDiagnostics from "../../../diagnostics/TraceDiagnostics.ts";
import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as EnvironmentHandlers from "./handlers.ts";
import { EnvironmentToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:preferences");
const threadId = ThreadId.make("thread:preferences");

it.effect("refuses a preferences update when the caller's turn ends while it waits", () =>
  Effect.gen(function* () {
    const caller = yield* Ref.make<OrchestrationV2ThreadShell>(liveThreadShell(threadId));
    const updates = yield* Ref.make(0);
    const checked = yield* Deferred.make<void>();
    const layerDependencies = Layer.mergeAll(
      ThreadCommandExecutor.layer,
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId,
        requestNamespace: "provider:preferences",
        thread: {
          threadId,
          providerSessionId: "provider:preferences",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () =>
          Ref.get(caller).pipe(Effect.tap(() => Deferred.succeed(checked, undefined))),
      }),
      Layer.mock(Environment.ServerEnvironment)({
        getDescriptor: Effect.succeed({
          environmentId,
          label: "Test",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0",
          capabilities: { repositoryIdentity: false },
        }),
      }),
      Layer.mock(Settings.ServerSettingsService)({
        getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        updateSettings: () =>
          Ref.update(updates, (count) => count + 1).pipe(Effect.as(DEFAULT_SERVER_SETTINGS)),
      }),
    );
    yield* Effect.gen(function* () {
      const toolkit = yield* EnvironmentToolkit;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const holder = yield* executor
        .withLock(
          threadId,
          Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(held);
      const update = yield* toolkit
        .handle("t3_environment_preferences_update", { newWorktreesStartFromOrigin: true })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild);
      yield* Deferred.await(checked);
      yield* Ref.update(caller, (shell) => ({ ...shell, activeRunId: null }));
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(holder);
      const result = yield* Fiber.join(update);
      expect(result.at(-1)?.result).toMatchObject({ code: "parent_not_active" });
      expect(yield* Ref.get(updates)).toBe(0);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
          Layer.provideMerge(layerDependencies),
        ),
      ),
    );
  }),
);

it("keeps agent feedback out of the preferences agents read and write", () => {
  expect(
    EnvironmentHandlers.preferences({
      ...DEFAULT_SERVER_SETTINGS,
      agentFeedback: { mode: "auto" },
    }),
  ).not.toHaveProperty("agentFeedback");
  expect(
    Object.keys(EnvironmentToolkit.tools.t3_environment_preferences_update.parametersSchema.fields),
  ).not.toContain("agentFeedback");
});

it.effect("returns client crashes once, apart from the server failures", () =>
  Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const result = yield* toolkit
      .handle("t3_environment_errors_read", {})
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(result.at(-1)?.result).toEqual({
      clientCrashes: [
        {
          at: "2026-11-18T16:32:40.000Z",
          kind: "route",
          route: "/environment/thread",
          message: "t is not defined",
          stack: "ReferenceError: t is not defined\n    at branchMismatchBannerItem",
          surface: "desktop",
          appVersion: "0.18.0",
        },
      ],
      serverFailures: [
        {
          name: "PreviewToolkit.invoke",
          cause: "Preview automation timed out",
          count: 2,
          lastSeenAt: "2026-11-18T16:00:00.000Z",
        },
      ],
    });
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId,
              requestNamespace: "provider:errors",
              thread: undefined,
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({}),
            Layer.mock(Environment.ServerEnvironment)({
              getDescriptor: Effect.succeed({
                environmentId,
                label: "Test",
                platform: { os: "linux", arch: "x64" },
                serverVersion: "0.0.0",
                capabilities: { repositoryIdentity: false },
              }),
            }),
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-environment-errors-" }).pipe(
              Layer.provide(NodeServices.layer),
            ),
            Layer.mock(TraceDiagnostics.TraceDiagnostics)({
              readClientCrashes: () =>
                Effect.succeed([
                  {
                    endedAt: DateTime.makeUnsafe("2026-11-18T16:32:40.000Z"),
                    kind: "route",
                    route: "/environment/thread",
                    message: "t is not defined",
                    stack: "ReferenceError: t is not defined\n    at branchMismatchBannerItem",
                    surface: "desktop",
                    appVersion: "0.18.0",
                  },
                ]),
              read: () =>
                Effect.succeed({
                  commonFailures: [
                    {
                      name: TraceDiagnostics.CLIENT_CRASH_SPAN_NAME,
                      cause: "t is not defined",
                      count: 1,
                      lastSeenAt: DateTime.makeUnsafe("2026-11-18T16:32:40.000Z"),
                      traceId: "trace-crash",
                      spanId: "span-crash",
                    },
                    {
                      name: "PreviewToolkit.invoke",
                      cause: "Preview automation timed out",
                      count: 2,
                      lastSeenAt: DateTime.makeUnsafe("2026-11-18T16:00:00.000Z"),
                      traceId: "trace-preview",
                      spanId: "span-preview",
                    },
                  ],
                } as never),
            }),
          ),
        ),
      ),
    ),
  ),
);

const jam = McpServerId.make("jam");
const files = McpServerId.make("files");
const projectId = ProjectId.make("project:mcp");
const withServers = (
  overrides: ServerSettings["projectSettingsOverrides"] = {},
): ServerSettings => ({
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: {
    [jam]: {
      enabled: false,
      transport: {
        type: "http",
        url: "https://user:pw@mcp.jam.test/mcp?token=secret",
        headers: { Authorization: "Bearer secret" },
      },
    },
    [files]: {
      name: "Files",
      enabled: true,
      transport: { type: "stdio", command: "files-mcp", args: [], env: {}, cwd: "thread" },
    },
  },
  projectSettingsOverrides: overrides,
});

it("lists MCP servers with their project switch and never their credentials", () => {
  const rows = EnvironmentHandlers.mcpServerRows(
    withServers({ [projectId]: { mcpServers: { [jam]: { enabled: true } } } }),
    projectId,
  );
  expect(rows).toEqual([
    {
      id: jam,
      name: null,
      transport: "http",
      host: "mcp.jam.test",
      enabled: false,
      projectEnabled: true,
      effective: true,
    },
    {
      id: files,
      name: "Files",
      transport: "stdio",
      host: null,
      enabled: true,
      projectEnabled: null,
      effective: true,
    },
  ]);
  expect(JSON.stringify(rows)).not.toContain("secret");
});

it.effect("switches a server for one project and keeps the project's other overrides", () =>
  Effect.gen(function* () {
    const patches = yield* Ref.make<ReadonlyArray<ServerSettingsPatch>>([]);
    const current = withServers({
      [projectId]: { mcpServers: { [files]: { enabled: false } } },
    });
    const layerDependencies = Layer.mergeAll(
      ThreadCommandExecutor.layer,
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId,
        requestNamespace: "provider:mcp-switch",
        thread: {
          threadId,
          providerSessionId: "provider:mcp-switch",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
      }),
      Layer.mock(Environment.ServerEnvironment)({
        getDescriptor: Effect.succeed({
          environmentId,
          label: "Test",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0",
          capabilities: { repositoryIdentity: false },
        }),
      }),
      Layer.mock(Settings.ServerSettingsService)({
        getSettings: Effect.succeed(current),
        updateSettings: (patch) =>
          Ref.update(patches, (all) => [...all, patch]).pipe(
            Effect.as({
              ...current,
              projectSettingsOverrides: {
                [projectId]: patch.projectSettingsOverrides?.[projectId] ?? {},
              },
            } as ServerSettings),
          ),
      }),
    );
    yield* Effect.gen(function* () {
      const toolkit = yield* EnvironmentToolkit;
      const run = (input: { serverId: McpServerId; enabled: boolean | null }) =>
        toolkit
          .handle("t3_mcp_server_switch", { projectId, ...input })
          .pipe(Stream.unwrap, Stream.runCollect);
      const on = yield* run({ serverId: jam, enabled: true });
      expect(on.at(-1)?.result).toMatchObject({ id: jam, projectEnabled: true, effective: true });
      expect((yield* Ref.get(patches))[0]?.projectSettingsOverrides).toEqual({
        [projectId]: { mcpServers: { [files]: { enabled: false }, [jam]: { enabled: true } } },
      });
      const inherit = yield* run({ serverId: files, enabled: null });
      expect(inherit.at(-1)?.result).toMatchObject({ id: files, projectEnabled: null });
      expect((yield* Ref.get(patches))[1]?.projectSettingsOverrides).toEqual({
        [projectId]: { mcpServers: {} },
      });
      const unknown = yield* run({ serverId: McpServerId.make("nope"), enabled: true });
      expect(unknown.at(-1)?.result).toMatchObject({ code: "invalid_request" });
      expect(yield* Ref.get(patches)).toHaveLength(2);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
          Layer.provideMerge(layerDependencies),
        ),
      ),
    );
  }),
);
