import {
  type AgentToolsList,
  type AgentToolsSkill,
  type McpServerConfig,
  McpServerId,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProviderSkill,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import {
  effectiveDisabledSkills,
  effectiveMcpServerEnabled,
  isSkillDisabled,
} from "@t3tools/shared/agentTools";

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
  readonly settings: Pick<
    ServerSettings,
    "mcpServers" | "projectSettingsOverrides" | "disabledSkills"
  >;
  readonly projectId: ProjectId;
  readonly toolOverrides?: ThreadToolOverrides | undefined;
  /** The managed policy forbids local (stdio) servers. */
  readonly localDenied: boolean;
  /** Skills of the provider instances that can switch one off for a thread. */
  readonly skillSources?: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly skills: ReadonlyArray<Pick<ServerProviderSkill, "name" | "description" | "enabled">>;
  }>;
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
    skills: listSkills(input),
  };
}

function listSkills(input: Parameters<typeof listAgentTools>[0]): ReadonlyArray<AgentToolsSkill> {
  const fromSettings = effectiveDisabledSkills({
    environment: input.settings.disabledSkills,
    project: input.settings.projectSettingsOverrides[input.projectId]?.disabledSkills,
  });
  const fromThread = effectiveDisabledSkills({
    environment: input.settings.disabledSkills,
    project: input.settings.projectSettingsOverrides[input.projectId]?.disabledSkills,
    thread: input.toolOverrides,
  });
  // A skill two instances share is one row, so the thread has one switch for it.
  const byName = new Map<
    string,
    { name: string; description?: string; providers: ProviderInstanceId[] }
  >();
  for (const { instanceId, skills } of input.skillSources ?? []) {
    for (const skill of skills) {
      if (!skill.enabled) continue;
      const key = skill.name.toLowerCase();
      const row = byName.get(key) ?? { name: skill.name, providers: [] };
      if (row.description === undefined && skill.description !== undefined) {
        row.description = skill.description;
      }
      if (!row.providers.includes(instanceId)) row.providers.push(instanceId);
      byName.set(key, row);
    }
  }
  return [...byName.values()]
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map(({ description, ...row }) => ({
      ...row,
      ...(description === undefined ? {} : { description }),
      settingsEnabled: !isSkillDisabled(row.name, fromSettings),
      enabled: !isSkillDisabled(row.name, fromThread),
    }));
}
