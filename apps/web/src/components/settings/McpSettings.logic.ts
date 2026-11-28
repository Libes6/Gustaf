import {
  isMcpCodeModeActive,
  MCP_TOOL_FILTER_DRIVERS,
  supportsMcpCodeMode,
  type McpImportableServer,
  type McpServerConfig,
  type McpServerStatus,
  type McpServerToolSummary,
  type ProviderDriverKind,
} from "@t3tools/contracts";

export type McpToolGroupMode = "all" | "none" | "custom";

/** A server this heavy is worth a warning where a provider loads every tool up front. */
const MCP_HEAVY_SERVER_TOKENS = 10_000;

export const isHeavyMcpServer = (status: Pick<McpServerStatus, "approxTokens">): boolean =>
  (status.approxTokens ?? 0) > MCP_HEAVY_SERVER_TOKENS;

/**
 * The tokens a server's tools take once the switched-off ones are left out, which is what agents
 * that filter tools load. Other providers skip servers with disabled tools.
 */
export function mcpServerWeight(
  status: Pick<McpServerStatus, "approxTokens" | "tools">,
  config: McpServerConfig | undefined,
): { readonly tokens: number } | undefined {
  if (isMcpCodeModeActive(config)) return undefined;
  const total = status.approxTokens;
  if (total === undefined) return undefined;
  const off = new Set(config?.disabledTools);
  const tools = status.tools ?? [];
  const kept = tools.filter((tool) => !off.has(tool.name));
  const priced = tools.length > 0 && tools.every((tool) => tool.approxTokens !== undefined);
  const tokens =
    off.size === 0 || !priced
      ? total
      : kept.reduce((sum, tool) => sum + (tool.approxTokens ?? 0), 0);
  return { tokens };
}

/** Which config changes ask for a new status check; switching tools or Code Mode does not. */
export function mcpStatusKey(config: McpServerConfig | undefined): string {
  if (config === undefined) return "";
  const { disabledTools: _disabledTools, codeMode: _codeMode, ...checked } = config;
  return JSON.stringify(checked);
}

export type McpCheckedStatuses = ReadonlyMap<string, { status: McpServerStatus; config: string }>;

/**
 * Records each answer under the configs the check was asked with. A check started right after an
 * edit must pass the edited configs: settings from before the save would file the answer under the
 * old config, and the row would wait for a check that already came back.
 */
export function recordMcpStatuses(
  previous: McpCheckedStatuses,
  configs: Readonly<Record<string, McpServerConfig>>,
  statuses: ReadonlyArray<McpServerStatus>,
): McpCheckedStatuses {
  const next = new Map(previous);
  for (const status of statuses) {
    next.set(status.id, { status, config: mcpStatusKey(configs[status.id]) });
  }
  return next;
}

/** The last answer for a server, if it was given for the config the server has now. */
export function currentMcpStatus(
  checked: McpCheckedStatuses,
  id: string,
  config: McpServerConfig | undefined,
): McpServerStatus | undefined {
  const entry = checked.get(id);
  return entry?.config === mcpStatusKey(config) ? entry.status : undefined;
}

/** Read-only tools first, as `annotations.readOnlyHint` declares; a tool without the hint writes. */
export function groupMcpTools(tools: ReadonlyArray<McpServerToolSummary>) {
  return {
    reads: tools.filter((tool) => tool.readOnly === true).map((tool) => tool.name),
    writes: tools.filter((tool) => tool.readOnly !== true).map((tool) => tool.name),
  };
}

export function mcpToolGroupMode(
  names: ReadonlyArray<string>,
  disabled: ReadonlyArray<string>,
): McpToolGroupMode {
  const off = names.filter((name) => disabled.includes(name)).length;
  return off === 0 ? "all" : off === names.length ? "none" : "custom";
}

/**
 * The disabled list after a group or a single tool is switched. Names outside `names` stay as
 * they are, so a tool the server stopped listing for now keeps its switch.
 */
export function setMcpToolsEnabled(
  disabled: ReadonlyArray<string>,
  names: ReadonlyArray<string>,
  enabled: boolean,
): ReadonlyArray<string> {
  const rest = disabled.filter((name) => !names.includes(name));
  return enabled ? rest : [...rest, ...names];
}

export function withDisabledTools(
  config: McpServerConfig,
  disabled: ReadonlyArray<string>,
): McpServerConfig {
  const { disabledTools: _previous, ...rest } = config;
  return disabled.length === 0 ? rest : { ...rest, disabledTools: [...disabled] };
}

/** Agents that get this server but would still see its disabled tools. */
export function mcpToolFilterUnsupported(
  providers: ReadonlyArray<ProviderDriverKind> | undefined,
  installed: ReadonlyArray<ProviderDriverKind>,
): ReadonlyArray<ProviderDriverKind> {
  return [...new Set(providers ?? installed)].filter(
    (driver) => !MCP_TOOL_FILTER_DRIVERS.includes(driver),
  );
}

/** Codex starts the servers of its own config.toml itself, so Gustaf's switches do not reach them. */
export const codexLoadsOwnServers = (installed: ReadonlyArray<ProviderDriverKind>): boolean =>
  installed.some((driver) => driver === "codex");

export function withCodeMode(config: McpServerConfig, enabled: boolean): McpServerConfig {
  const { codeMode: _previous, ...rest } = config;
  return enabled && supportsMcpCodeMode(config) ? { ...rest, codeMode: true } : rest;
}

function normalizedHttpEndpoint(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return undefined;
  }
}

/** Enabled native CLI entries pointing at the same endpoint as an active Code Mode server. */
export function nativeDuplicatesForCodeMode(
  config: McpServerConfig | undefined,
  nativeServers: ReadonlyArray<McpImportableServer> | null,
): ReadonlyArray<McpImportableServer> {
  if (!isMcpCodeModeActive(config) || config?.transport.type !== "http" || nativeServers === null) {
    return [];
  }
  const target = normalizedHttpEndpoint(config.transport.url);
  if (target === undefined) return [];
  return nativeServers.filter(
    (entry) =>
      entry.enabledInSource &&
      entry.transport.type === "http" &&
      normalizedHttpEndpoint(entry.transport.url) === target,
  );
}
