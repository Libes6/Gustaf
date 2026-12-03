import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type McpServerConfig,
  ProviderInstanceId,
  SecretRef,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedPolicy from "../../../policy/ManagedPolicy.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as McpServersHandlers from "./handlers.ts";
import { McpServersToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:mcp-add");
const threadId = ThreadId.make("thread:mcp-add");
const tokenRef = SecretRef.make("secret-ref:token");

const lastResult = <E, R>(
  handled: Effect.Effect<Stream.Stream<{ readonly result: unknown }, E, R>, E, R>,
) =>
  handled.pipe(
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((parts) => parts.at(-1)?.result),
  );

const makeServer = (options: {
  readonly existing?: Record<string, McpServerConfig>;
  readonly deniedLocal?: boolean;
}) =>
  Effect.gen(function* () {
    const written = yield* Ref.make<Record<string, McpServerConfig>>({});
    const consumed = yield* Ref.make<ReadonlyArray<string>>([]);
    const dependencies = Layer.mergeAll(
      ThreadCommandExecutor.layer,
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId,
        requestNamespace: "provider:mcp-add",
        thread: {
          threadId,
          providerSessionId: "provider:mcp-add",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
      }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed({ mcpServers: options.existing ?? {} } as never),
        updateSettings: (patch) =>
          Ref.update(written, (current) => ({ ...current, ...patch.mcpServers })).pipe(
            Effect.as({} as never),
          ),
      }),
      ManagedPolicy.layerTest(
        options.deniedLocal
          ? { schemaVersion: 1, organization: "Acme", limits: { localMcpServers: false } }
          : undefined,
      ),
      Layer.mock(SecretRequests.SecretRequests)({
        consume: ({ ref }) =>
          Ref.update(consumed, (current) => [...current, ref]).pipe(Effect.as("sk-live-123")),
      }),
    );
    const layer = McpToolAccess.HandlersLayer.layer(McpServersHandlers.layer).pipe(
      Layer.provideMerge(dependencies),
    );
    return { written, consumed, layer };
  });

it.effect("saves a server turned off and moves each secretRef into its env value", () =>
  Effect.gen(function* () {
    const { written, consumed, layer } = yield* makeServer({});
    yield* Effect.gen(function* () {
      const toolkit = yield* McpServersToolkit;
      const result = yield* lastResult(
        toolkit.handle("t3_mcp_server_add", {
          name: "Linear",
          command: "npx",
          args: ["-y", "linear-mcp"],
          values: { REGION: "eu" },
          secrets: { LINEAR_API_KEY: tokenRef },
        }),
      );
      expect(result).toMatchObject({ id: "linear", enabled: false });
    }).pipe(Effect.provide(layer));
    expect(yield* Ref.get(consumed)).toEqual([tokenRef]);
    const saved = (yield* Ref.get(written)).linear;
    expect(saved?.enabled).toBe(false);
    expect(saved?.transport).toMatchObject({
      type: "stdio",
      env: { REGION: "eu", LINEAR_API_KEY: "sk-live-123" },
    });
  }),
);

it.effect("numbers the id when the name is taken and sends http secrets as headers", () =>
  Effect.gen(function* () {
    const { written, layer } = yield* makeServer({
      existing: {
        linear: {
          enabled: true,
          transport: { type: "stdio", command: "x", args: [], env: {}, cwd: "thread" },
        },
      },
    });
    yield* Effect.gen(function* () {
      const toolkit = yield* McpServersToolkit;
      const result = yield* lastResult(
        toolkit.handle("t3_mcp_server_add", {
          name: "Linear",
          url: "https://mcp.linear.app/mcp",
          secrets: { Authorization: tokenRef },
        }),
      );
      expect(result).toMatchObject({ id: "linear-2", enabled: false });
    }).pipe(Effect.provide(layer));
    expect((yield* Ref.get(written))["linear-2"]?.transport).toMatchObject({
      type: "http",
      headers: { Authorization: "sk-live-123" },
    });
  }),
);

it.effect("refuses a bad server before it spends a secretRef", () =>
  Effect.gen(function* () {
    const { written, consumed, layer } = yield* makeServer({});
    yield* Effect.gen(function* () {
      const toolkit = yield* McpServersToolkit;
      expect(
        yield* lastResult(
          toolkit.handle("t3_mcp_server_add", {
            name: "Broken",
            url: "not a url",
            secrets: { Authorization: tokenRef },
          }),
        ),
      ).toMatchObject({ code: "invalid_request" });
    }).pipe(Effect.provide(layer));
    expect(yield* Ref.get(consumed)).toEqual([]);
    expect(yield* Ref.get(written)).toEqual({});
  }),
);

it.effect("refuses a local server when the organization disallows them, but not a remote one", () =>
  Effect.gen(function* () {
    const { layer } = yield* makeServer({ deniedLocal: true });
    yield* Effect.gen(function* () {
      const toolkit = yield* McpServersToolkit;
      expect(
        yield* lastResult(
          toolkit.handle("t3_mcp_server_add", {
            name: "Local",
            command: "npx",
          }),
        ),
      ).toMatchObject({ code: "invalid_request" });
      expect(
        yield* lastResult(
          toolkit.handle("t3_mcp_server_add", {
            name: "Remote",
            url: "https://example.com/mcp",
          }),
        ),
      ).toMatchObject({ id: "remote", enabled: false });
    }).pipe(Effect.provide(layer));
  }),
);
