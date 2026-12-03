import {
  McpServerConfig,
  McpServerId,
  OrchestratorMcpFailure,
  type ProjectId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { toMcpServerName } from "../../../mcpServers/import/matcher.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedPolicy from "../../../policy/ManagedPolicy.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { McpServersToolkit } from "./tools.ts";

const decodeConfig = Schema.decodeUnknownEffect(McpServerConfig);
const decodeId = Schema.decodeUnknownEffect(McpServerId);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const SERVER_ID_MAX = 32;

/** The name as an id, numbered when another server already has it. */
const freeId = (name: string, taken: ReadonlySet<string>) => {
  const base = toMcpServerName(name);
  if (base === "") return undefined;
  for (let n = 1; n < 100; n++) {
    const suffix = n === 1 ? "" : `-${n}`;
    const candidate = `${base.slice(0, SERVER_ID_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return undefined;
};

export const layer = McpToolAccess.toLayer(McpServersToolkit, {
  t3_mcp_server_add: McpToolAccess.writesEnvironment(
    ({ name, command, args, url, values, secrets, requiresSignIn }, check) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const settings = yield* ServerSettings.ServerSettingsService;
        const policy = yield* ManagedPolicy.ManagedPolicy;
        const secretRequests = yield* SecretRequests.SecretRequests;

        const stdio = command !== undefined;
        if (stdio === (url !== undefined)) {
          return yield* invalid("Give `command` for a local server or `url` for a remote one.");
        }
        if (stdio && ManagedPolicy.deniedBy(policy, "localMcpServers") !== undefined) {
          return yield* invalid("An administrator does not allow local MCP servers here.");
        }

        const refs = secrets ?? {};
        const plain = values ?? {};
        const clash = Object.keys(refs).find((key) => Object.hasOwn(plain, key));
        if (clash !== undefined) {
          return yield* invalid(`${clash} is both a plain value and a secretRef. Give it once.`);
        }

        const build = (secretValues: Record<string, string>) => {
          const slots = { ...plain, ...secretValues };
          return decodeConfig({
            name,
            enabled: false,
            transport: stdio
              ? { type: "stdio", command, args: args ?? [], env: slots }
              : {
                  type: "http",
                  url,
                  headers: slots,
                  ...(requiresSignIn === true ? { requiresSignIn: true } : {}),
                },
          }).pipe(
            Effect.mapError((error) => invalid(`This server is not valid: ${error.message}`)),
          );
        };

        const add = Effect.gen(function* () {
          // The turn may have ended, or the thread's modes changed, while this waited for the lock.
          yield* check;
          const existing = (yield* settings.getSettings.pipe(Effect.mapError(unavailable)))
            .mcpServers;
          const id = freeId(name, new Set(Object.keys(existing)));
          if (id === undefined)
            return yield* invalid("Give the server a name with letters or digits.");
          const serverId = yield* decodeId(id).pipe(
            Effect.mapError(() => invalid(`${id} is a reserved server name. Pick another name.`)),
          );

          // Checked with placeholders first, so a bad config does not burn the user's one-use values.
          yield* build(Object.fromEntries(Object.keys(refs).map((key) => [key, "x"])));

          let secretValues: Record<string, string> = {};
          const entries = Object.entries(refs);
          if (entries.length > 0) {
            if (scope.thread === undefined) {
              return yield* invalid(
                "A secretRef belongs to a thread, so only a thread can pass one.",
              );
            }
            const shell = yield* threads
              .getThreadShell(scope.thread.threadId)
              .pipe(Effect.mapError(unavailable));
            if (shell === null) return yield* unavailable();
            const projectId: ProjectId = shell.projectId;
            secretValues = Object.fromEntries(
              yield* Effect.forEach(entries, ([key, ref]) =>
                secretRequests.consume({ ref, projectId }).pipe(
                  Effect.map((value) => [key, value] as const),
                  Effect.mapError((error) =>
                    invalid(`The secretRef for ${key} cannot be used: ${error.message} Ask again.`),
                  ),
                ),
              ),
            );
          }

          const config = yield* build(secretValues);
          yield* settings
            .updateSettings({ mcpServers: { [serverId]: config } })
            .pipe(Effect.mapError(unavailable));
          return {
            id: serverId,
            enabled: false as const,
            note: "Saved turned off. Tell the user to switch it on in Settings, MCP; nothing runs until they do.",
          };
        });
        return yield* scope.thread === undefined
          ? add
          : executor.withLock(scope.thread.threadId, add);
      }),
  ),
});
