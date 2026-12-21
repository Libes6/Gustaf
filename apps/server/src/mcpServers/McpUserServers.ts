import {
  isMcpCodeModeActive,
  isSecretReference,
  type McpServerConfig,
  type McpServerId,
  type ProjectId,
  type ProviderDriverKind,
  type SecretReference,
  type ServerSettings as ServerSettingsValue,
  type SettingsSecretValue,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import type { McpUserServer, NativeMcpSources } from "@t3tools/provider-core/server/mcpSession";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import { effectiveMcpServerEnabled } from "@t3tools/shared/agentTools";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { McpServerAuth } from "./McpServerAuth.ts";
import { NativeMcpConfigs } from "./import/NativeMcpConfigs.ts";
import type { NativeMcpServer } from "./import/nativeMcp.ts";
import {
  commandInDirectory,
  findNativeDuplicate,
  nativeServersForProvider,
  toMcpServerName,
} from "./import/matcher.ts";
import * as ServerSettings from "../serverSettings.ts";

/** A user MCP server ready to hand a provider; the provider starts it. */
export type ResolvedMcpServer = McpUserServer & { readonly id: McpServerId };

/** An enabled server left out of a session because it cannot start, with the reason. */
export interface SkippedMcpServer {
  readonly id: McpServerId;
  readonly reason: string;
}

/** A Code Mode server whose provider also loads the same endpoint from its own native config. */
export interface CodeModeNativeDuplicate {
  readonly id: McpServerId;
  readonly nativeName: string;
  readonly source: NativeMcpServer["source"];
  readonly sourcePath: string;
}

export class McpUserServers extends Context.Service<
  McpUserServers,
  {
    /**
     * The user MCP servers enabled for a thread, with secrets read. Never fails, so a session
     * always starts: a server whose settings or secrets cannot be read is left out and logged.
     */
    readonly resolveForThread: (input: {
      readonly projectId: ProjectId;
      /** The session's provider; servers limited to other providers are left out. */
      readonly driver: ProviderDriverKind;
      /** The thread's working directory: its worktree when it has one. */
      readonly cwd: string;
      /**
       * Set when the provider also loads its own native MCP config: a server it already loads is
       * left out so it does not start twice. Omit for isolated provider homes.
       */
      readonly native?: NativeMcpSources;
      /** Servers the caller already knows will not start, with the reason; they are left out. */
      readonly unusable?: ReadonlyMap<McpServerId, string>;
      /** Set for agents that honor `disabledTools`; others are never sent it. */
      readonly filtersTools?: boolean;
      /** The thread's own switches, which win over settings and project overrides. */
      readonly toolOverrides?: ThreadToolOverrides;
    }) => Effect.Effect<{
      readonly gatewayEnabled?: boolean;
      readonly servers: ReadonlyArray<ResolvedMcpServer>;
      readonly skipped: ReadonlyArray<SkippedMcpServer>;
      /** Enabled servers suppressed from direct provider config because Code Mode owns them. */
      readonly codeModeServers?: ReadonlyArray<McpServerId>;
      /** Code Mode servers that also match an enabled native config the provider may still load. */
      readonly codeModeNativeDuplicates?: ReadonlyArray<CodeModeNativeDuplicate>;
    }>;
    /**
     * Changes when what `resolveForThread` would hand a session changes: settings, a sign-in's
     * token or its refresh falling due, or the servers known not to start. It reads memory only,
     * so it can run before every turn; native configs and secret values are not part of it.
     */
    readonly sessionKey: (input: {
      readonly projectId: ProjectId;
      readonly driver: ProviderDriverKind;
      readonly unusable?: ReadonlyMap<McpServerId, string>;
      readonly filtersTools?: boolean;
      readonly toolOverrides?: ThreadToolOverrides;
    }) => Effect.Effect<string>;
    /** Whether at least one enabled Code Mode server applies to this project and provider. */
    readonly hasCodeModeServers?: (input: {
      readonly projectId: ProjectId;
      readonly driver: ProviderDriverKind;
      readonly toolOverrides?: ThreadToolOverrides;
    }) => Effect.Effect<boolean>;
    readonly gatewayTarget?: (input: {
      id: string;
      url: string;
      projectId: ProjectId;
      driver: ProviderDriverKind;
      toolOverrides?: ThreadToolOverrides;
    }) => Effect.Effect<ResolvedMcpServer | undefined>;
    /** One server as a session would get it, or why it cannot start. */
    readonly resolveServer: (input: {
      readonly id: McpServerId;
      readonly server: McpServerConfig;
      readonly cwd: string;
      /** Refreshes a Gustaf sign-in's token first, for a server that just refused it. */
      readonly refreshToken?: boolean;
    }) => Effect.Effect<ResolvedMcpServer | { readonly unusable: string }>;
  }
>()("t3/mcpServers/McpUserServers") {}

const WINDOWS_SHIM = /\.(?:cmd|bat)$/i;

// Plain settings values and strings, which always serialize.
const keyOf = (parts: unknown) => JSON.stringify(parts);

/** An http server is sent a Gustaf sign-in's token unless the user set their own header. */
export const usesGustafSignIn = ({ transport }: McpServerConfig) =>
  transport.type === "http" &&
  transport.bearerTokenEnvVar === undefined &&
  !Object.keys(transport.headers).some((key) => key.toLowerCase() === "authorization");

const slotsOf = ({ transport }: McpServerConfig) =>
  transport.type === "stdio" ? transport.env : transport.headers;

/**
 * Why a server was left out, as thread notices show it. Every reader of the thread sees these,
 * so they never carry commands, server output or secrets; Settings → MCP shows the details.
 */
export const SKIP_REASONS = {
  secret: "A secret it needs cannot be read.",
  command: "Its command was not found.",
  needsAuth: "Needs sign-in.",
  failed: "Did not start.",
  toolFilter: "This provider cannot enforce disabled tools.",
} as const;

type Unusable = { readonly unusable: string; readonly reason: string };

// Runs once per server inside the traced resolve calls below.
const withSecrets = Effect.fnUntraced(function* (
  id: McpServerId,
  server: McpServerConfig,
  cwd: string,
  literal: (value: SettingsSecretValue) => string | undefined,
  bearer: string | undefined,
  filtersTools = true,
): Effect.fn.Return<ResolvedMcpServer | Unusable> {
  if (!filtersTools && (server.disabledTools?.length ?? 0) > 0) {
    return { unusable: SKIP_REASONS.toolFilter, reason: SKIP_REASONS.toolFilter };
  }
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(slotsOf(server))) {
    const secret = literal(value);
    if (secret === undefined) {
      return { unusable: `The secret for ${key} cannot be read.`, reason: SKIP_REASONS.secret };
    }
    values[key] = secret;
  }
  const { transport } = server;
  const disabledTools =
    !filtersTools || server.disabledTools === undefined || server.disabledTools.length === 0
      ? {}
      : { disabledTools: server.disabledTools };
  if (transport.type === "http") {
    const environment = yield* HostProcess.Environment;
    const token =
      transport.bearerTokenEnvVar === undefined
        ? bearer
        : environment[transport.bearerTokenEnvVar]?.trim();
    if (transport.bearerTokenEnvVar !== undefined && !token) {
      return {
        unusable: "The bearer token environment variable is unavailable.",
        reason: SKIP_REASONS.secret,
      };
    }
    if (
      transport.requiresSignIn === true &&
      token === undefined &&
      !Object.keys(values).some((key) => key.toLowerCase() === "authorization")
    ) {
      return { unusable: SKIP_REASONS.needsAuth, reason: SKIP_REASONS.needsAuth };
    }
    return {
      type: "http",
      id,
      ...disabledTools,
      url: transport.url,
      headers: token === undefined ? values : { ...values, Authorization: `Bearer ${token}` },
    };
  }
  const platform = yield* HostProcess.Platform;
  const hostEnvironment = yield* HostProcess.Environment;
  const resolveExecutable = yield* SpawnExecutableResolution;
  const isPathKey = (key: string) =>
    platform === "win32" ? key.toUpperCase() === "PATH" : key === "PATH";
  const hostPathKey = Object.keys(hostEnvironment).find(isPathKey);
  // Providers spawn without a login shell, so the server needs the PATH the server hydrated.
  const env =
    hostPathKey === undefined || Object.keys(values).some(isPathKey)
      ? values
      : { [hostPathKey]: hostEnvironment[hostPathKey] ?? "", ...values };
  const serverCwd = transport.cwd === "thread" ? cwd : transport.cwd;
  const { command } = transport;
  // Providers spawn from their own directory, so a relative path is pinned to the server's cwd.
  const pinned = commandInDirectory(command, serverCwd);
  // A provider that cannot start one server may refuse the whole session (Antigravity does).
  const executable = yield* Effect.promise(() =>
    Promise.resolve(resolveExecutable(pinned, platform, { ...hostEnvironment, ...env })),
  );
  if (executable === undefined) {
    return { unusable: `Command not found: ${command}`, reason: SKIP_REASONS.command };
  }
  return {
    type: "stdio",
    id,
    ...disabledTools,
    // Node and most provider runtimes cannot spawn npm's `.cmd` shims by their bare name.
    command: pinned !== command || WINDOWS_SHIM.test(executable) ? executable : command,
    args: transport.args,
    env,
    cwd: serverCwd,
  };
});

function normalizedHttpEndpoint(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return undefined;
  }
}

function findCodeModeNativeDuplicate(
  id: McpServerId,
  url: string,
  nativeServers: ReadonlyArray<NativeMcpServer>,
): NativeMcpServer | undefined {
  const byNameAndUrl = findNativeDuplicate({ name: id, transport: "http", url }, nativeServers);
  if (byNameAndUrl !== undefined) return byNameAndUrl;
  const target = normalizedHttpEndpoint(url);
  if (target === undefined) return undefined;
  return nativeServers.find(
    (native) => native.transport === "http" && normalizedHttpEndpoint(native.url) === target,
  );
}
const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* SecretResolver.SecretResolver;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const nativeConfigs = yield* NativeMcpConfigs;
  const auth = yield* McpServerAuth;

  const bearerFor = (id: McpServerId, server: McpServerConfig, force = false) =>
    server.transport.type === "http" && usesGustafSignIn(server)
      ? auth.accessToken(id, server.transport.url, { force })
      : Effect.undefined;

  const readNativeServers = Effect.fn("McpUserServers.readNativeServers")(function* (
    native: NativeMcpSources,
    cwd: string,
  ) {
    const { servers, errors } = yield* nativeConfigs.list({
      homeDir: native.homeDir,
      ...(native.codexHome === undefined ? {} : { codexHome: native.codexHome }),
      projectDir: cwd,
    });
    if (errors.length > 0) {
      yield* Effect.logWarning("Some native MCP configs could not be read", {
        paths: errors.map((error) => error.sourcePath),
      });
    }
    return nativeServersForProvider(native.provider, servers, cwd, {
      includeProjectMcpJson: native.includeProjectMcpJson ?? false,
    }).map((server) => ({
      ...server,
      ...(server.transport === "stdio" ? { cwd: server.cwd ?? cwd } : {}),
      name: toMcpServerName(server.name),
    }));
  });

  const enabledFor = (
    current: Pick<ServerSettingsValue, "mcpServers" | "projectSettingsOverrides">,
    input: {
      readonly projectId: ProjectId;
      readonly driver: ProviderDriverKind;
      readonly toolOverrides?: ThreadToolOverrides;
    },
  ) => {
    const overrides = current.projectSettingsOverrides[input.projectId]?.mcpServers;
    const localDenied = ManagedPolicy.deniedBy(policy, "localMcpServers") !== undefined;
    return (Object.entries(current.mcpServers) as Array<[McpServerId, McpServerConfig]>)
      .filter(([id, server]) =>
        effectiveMcpServerEnabled(
          overrides?.[id]?.enabled ?? server.enabled,
          id,
          input.toolOverrides,
        ),
      )
      .filter(([, server]) => server.providers?.includes(input.driver) ?? true)
      .filter(([, server]) => !(localDenied && server.transport.type === "stdio"));
  };

  const resolveForThread = Effect.fn("McpUserServers.resolveForThread")(function* (input: {
    readonly projectId: ProjectId;
    readonly driver: ProviderDriverKind;
    readonly cwd: string;
    readonly native?: NativeMcpSources;
    readonly unusable?: ReadonlyMap<McpServerId, string>;
    readonly filtersTools?: boolean;
    readonly toolOverrides?: ThreadToolOverrides;
  }) {
    const none = {
      servers: [],
      skipped: [],
      codeModeServers: [],
      codeModeNativeDuplicates: [],
    };
    const current = yield* settings.getSettings.pipe(
      Effect.catchTags({
        ServerSettingsError: (cause) =>
          Effect.logWarning("MCP servers left out of a session: settings unreadable", {
            cause,
          }).pipe(Effect.as(undefined)),
      }),
    );
    if (current === undefined) return none;
    const enabled = enabledFor(current, input);
    if (enabled.length === 0) return none;
    const nativeServers =
      input.native === undefined ? [] : yield* readNativeServers(input.native, input.cwd);

    const directEnabled: Array<[McpServerId, McpServerConfig]> = [];
    const codeModeServers: Array<McpServerId> = [];
    const codeModeNativeDuplicates: Array<CodeModeNativeDuplicate> = [];
    for (const [id, server] of enabled) {
      if (isMcpCodeModeActive(server) && server.transport.type === "http") {
        codeModeServers.push(id);
        const duplicate = findCodeModeNativeDuplicate(id, server.transport.url, nativeServers);
        if (duplicate !== undefined) {
          codeModeNativeDuplicates.push({
            id,
            nativeName: duplicate.name,
            source: duplicate.source,
            sourcePath: duplicate.sourcePath,
          });
          yield* Effect.logWarning(
            "Code Mode MCP server is also configured natively by the provider",
            {
              mcpServerId: id,
              driver: input.driver,
              nativeName: duplicate.name,
              source: duplicate.source,
              sourcePath: duplicate.sourcePath,
            },
          );
        }
        continue;
      }
      directEnabled.push([id, server]);
    }

    const references = directEnabled.flatMap(([, server]) =>
      Object.values(slotsOf(server)).filter(isSecretReference),
    );
    const read = references.length === 0 ? [] : yield* secrets.read(references);
    const secretFor = new Map<SecretReference, string | undefined>(
      references.map((reference, index) => [reference, read[index]]),
    );
    const literal = (value: SettingsSecretValue) =>
      isSecretReference(value) ? secretFor.get(value)?.trim() || undefined : value;

    const servers: Array<ResolvedMcpServer> = [];
    const skipped: Array<SkippedMcpServer> = [];
    for (const [id, server] of directEnabled) {
      const known = input.unusable?.get(id);
      const result =
        known === undefined
          ? yield* withSecrets(
              id,
              server,
              input.cwd,
              literal,
              yield* bearerFor(id, server),
              input.filtersTools === true,
            )
          : { unusable: known, reason: known };
      if ("unusable" in result) {
        yield* Effect.logWarning("MCP server left out of a session: it cannot start", {
          mcpServerId: id,
          driver: input.driver,
          reason: result.unusable,
        });
        skipped.push({ id, reason: result.reason });
        continue;
      }
      const { transport } = server;
      const duplicate = findNativeDuplicate(
        transport.type === "http"
          ? {
              name: id,
              transport: "http",
              url: transport.url,
              headers: result.type === "http" ? result.headers : {},
            }
          : {
              name: id,
              transport: "stdio",
              command: transport.command,
              args: transport.args,
              cwd: transport.cwd === "thread" ? input.cwd : transport.cwd,
              env: Object.fromEntries(
                Object.entries(transport.env).map(([key, value]) => [key, literal(value)]),
              ),
            },
        nativeServers,
      );
      // Native copies share this server's name, so a copy with tools switched off takes the native
      // one's place in the provider's config rather than running beside it.
      if (result.disabledTools === undefined && duplicate !== undefined) continue;
      servers.push(result);
    }
    return {
      ...(current.mcpGatewayEnabled ? { gatewayEnabled: true } : {}),
      servers,
      skipped,
      codeModeServers,
      codeModeNativeDuplicates,
    };
  });

  const resolveServer = Effect.fn("McpUserServers.resolveServer")(function* (input: {
    readonly id: McpServerId;
    readonly server: McpServerConfig;
    readonly cwd: string;
    readonly refreshToken?: boolean;
  }) {
    const references = Object.values(slotsOf(input.server)).filter(isSecretReference);
    const read = references.length === 0 ? [] : yield* secrets.read(references);
    const secretFor = new Map<SecretReference, string | undefined>(
      references.map((reference, index) => [reference, read[index]]),
    );
    const bearer = yield* bearerFor(input.id, input.server, input.refreshToken === true);
    return yield* withSecrets(
      input.id,
      input.server,
      input.cwd,
      (value) => (isSecretReference(value) ? secretFor.get(value)?.trim() || undefined : value),
      bearer,
    );
  });

  const sessionKey = Effect.fn("McpUserServers.sessionKey")(function* (input: {
    readonly projectId: ProjectId;
    readonly driver: ProviderDriverKind;
    readonly unusable?: ReadonlyMap<McpServerId, string>;
    readonly filtersTools?: boolean;
    readonly toolOverrides?: ThreadToolOverrides;
  }) {
    const current = yield* settings.getSettings.pipe(Effect.option);
    if (Option.isNone(current)) return keyOf(null);
    const parts = yield* Effect.forEach(enabledFor(current.value, input), ([id, server]) =>
      Effect.gen(function* () {
        if (isMcpCodeModeActive(server) && server.transport.type === "http") {
          return [id, { codeMode: true, url: server.transport.url }] as const;
        }
        const { codeMode: _codeMode, ...rest } = server;
        return [
          id,
          rest,
          server.transport.type === "http" && usesGustafSignIn(server)
            ? yield* auth.tokenState(id, server.transport.url)
            : null,
          input.unusable?.has(id) === true,
        ] as const;
      }),
    );
    return keyOf([current.value.mcpGatewayEnabled, parts]);
  });

  const hasCodeModeServers = Effect.fn("McpUserServers.hasCodeModeServers")(function* (input: {
    readonly projectId: ProjectId;
    readonly driver: ProviderDriverKind;
    readonly toolOverrides?: ThreadToolOverrides;
  }) {
    const current = yield* settings.getSettings.pipe(Effect.option);
    if (Option.isNone(current)) return false;
    return enabledFor(current.value, input).some(([, server]) => isMcpCodeModeActive(server));
  });

  return McpUserServers.of({
    gatewayTarget: Effect.fn("McpUserServers.gatewayTarget")(function* (input) {
      const current = yield* settings.getSettings.pipe(Effect.orElseSucceed(() => undefined));
      if (!current?.mcpGatewayEnabled) return undefined;
      const entry = enabledFor(current, input).find(([id]) => id === input.id);
      if (!entry) return undefined;
      const [id, server] = entry;
      if (
        server.transport.type !== "http" ||
        server.transport.url !== input.url ||
        isMcpCodeModeActive(server)
      )
        return undefined;
      const target = yield* resolveServer({ id, server, cwd: "" });
      return "unusable" in target ? undefined : target;
    }),
    resolveForThread,
    resolveServer,
    sessionKey,
    hasCodeModeServers,
  });
});

export const layer = Layer.effect(McpUserServers, make);
