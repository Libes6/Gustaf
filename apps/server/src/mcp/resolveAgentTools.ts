import {
  type AgentToolsList,
  type McpServerConfig,
  McpServerId,
  type ProjectId,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { effectiveMcpServerEnabled } from "@t3tools/shared/agentTools";

/** What a row shows for a server: its command line or URL without credentials, never a secret. */
function mcpServerSummary({ transport }: McpServerConfig): string {
  if (transport.type === "stdio") return [transport.command, ...transport.args].join(" ");
  try {
    const url = new URL(transport.url);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "";
  }
}

/**
 * The MCP servers a new thread in `projectId`, or `thread`'s next session, gets: settings, then
 * the project's switch, then the thread's. Reads only what clients may see.
 */
export function listAgentTools(input: {
  readonly settings: Pick<ServerSettings, "mcpServers" | "projectSettingsOverrides">;
  readonly projectId: ProjectId;
  readonly toolOverrides?: ThreadToolOverrides | undefined;
  /** The managed policy forbids local (stdio) servers. */
  readonly localDenied: boolean;
}): AgentToolsList {
  const projectOverrides = input.settings.projectSettingsOverrides[input.projectId]?.mcpServers;
  return {
    mcpServers: Object.entries(input.settings.mcpServers).map(([rawId, server]) => {
      const id = McpServerId.make(rawId);
      const blocked = input.localDenied && server.transport.type === "stdio";
      const settingsEnabled = !blocked && (projectOverrides?.[id]?.enabled ?? server.enabled);
      return {
        id,
        name: server.name ?? id,
        summary: mcpServerSummary(server),
        settingsEnabled,
        enabled: !blocked && effectiveMcpServerEnabled(settingsEnabled, id, input.toolOverrides),
      };
    }),
    skills: [],
  };
}
