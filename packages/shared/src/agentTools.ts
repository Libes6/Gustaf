import type {
  AgentToolsMcpServer,
  AgentToolsSkill,
  DisabledSkills,
  DisabledSkillsProjectOverride,
  OrchestrationV2ThreadShell,
  ThreadToolOverrides,
} from "@t3tools/contracts";

const lower = (name: string) => name.toLowerCase();

const sameSwitches = (
  left: Readonly<Record<string, boolean>> | undefined,
  right: Readonly<Record<string, boolean>> | undefined,
) => {
  const a = Object.entries(left ?? {});
  const b = right ?? {};
  return a.length === Object.keys(b).length && a.every(([name, on]) => b[name] === on);
};

export function threadToolOverridesEqual(
  left: ThreadToolOverrides | undefined,
  right: ThreadToolOverrides | undefined,
): boolean {
  return (
    sameSwitches(left?.mcpServers, right?.mcpServers) && sameSwitches(left?.skills, right?.skills)
  );
}

/** Overrides with nothing switched are stored as absent, so "no overrides" has one shape. */
export function normalizeThreadToolOverrides(
  overrides: ThreadToolOverrides | undefined,
): ThreadToolOverrides | undefined {
  const mcpServers = overrides?.mcpServers ?? {};
  const skills = overrides?.skills ?? {};
  const hasServers = Object.keys(mcpServers).length > 0;
  const hasSkills = Object.keys(skills).length > 0;
  if (!hasServers && !hasSkills) return undefined;
  return { ...(hasServers ? { mcpServers } : {}), ...(hasSkills ? { skills } : {}) };
}

/** A thread's switch for one server wins over settings; a server it does not name follows them. */
export function effectiveMcpServerEnabled(
  settingsEnabled: boolean,
  serverId: string,
  overrides: ThreadToolOverrides | undefined,
): boolean {
  return overrides?.mcpServers?.[serverId] ?? settingsEnabled;
}

/** The skill names an agent must not see: the environment's, each project switch, then the thread's. */
export function effectiveDisabledSkills(input: {
  readonly environment: DisabledSkills;
  readonly project?: DisabledSkillsProjectOverride | undefined;
  readonly thread?: ThreadToolOverrides | undefined;
}): ReadonlyArray<string> {
  const disabled = new Map<string, string>(input.environment.map((name) => [lower(name), name]));
  const apply = (switches: Readonly<Record<string, boolean>> | undefined, offIs: boolean) => {
    for (const [name, value] of Object.entries(switches ?? {})) {
      if (value === offIs) disabled.set(lower(name), name);
      else disabled.delete(lower(name));
    }
  };
  // A project's `true` turns a skill off; a thread's `true` turns it on.
  apply(input.project, true);
  apply(input.thread?.skills, false);
  return [...disabled.values()];
}

export function isSkillDisabled(name: string, disabled: ReadonlyArray<string>): boolean {
  return disabled.some((entry) => lower(entry) === lower(name));
}

const SETTLED_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "idle",
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

/** The server refuses new switches while a run is unfinished or a request waits for an answer. */
export function threadToolSwitchesLocked(
  thread: Pick<OrchestrationV2ThreadShell, "status" | "pendingRuntimeRequest">,
): boolean {
  return !SETTLED_STATUSES.has(thread.status) || thread.pendingRuntimeRequest !== null;
}

/**
 * The thread's overrides after one server is switched. A switch equal to what settings give is
 * dropped, so the map holds only real differences; skills and unlisted servers are kept as they are.
 */
export function withMcpServerSwitch(input: {
  readonly current: ThreadToolOverrides | undefined;
  readonly server: Pick<AgentToolsMcpServer, "id" | "settingsEnabled">;
  readonly enabled: boolean;
}): ThreadToolOverrides {
  const { [input.server.id]: _previous, ...rest } = input.current?.mcpServers ?? {};
  const mcpServers =
    input.enabled === input.server.settingsEnabled
      ? rest
      : { ...rest, [input.server.id]: input.enabled };
  return (
    normalizeThreadToolOverrides({
      ...(input.current?.skills ? { skills: input.current.skills } : {}),
      mcpServers,
    }) ?? {}
  );
}

/** A thread's switch for one skill wins over settings; names match without regard to case. */
export function effectiveSkillEnabled(
  skill: Pick<AgentToolsSkill, "name" | "settingsEnabled">,
  overrides: ThreadToolOverrides | undefined,
): boolean {
  const match = Object.entries(overrides?.skills ?? {}).find(
    ([name]) => lower(name) === lower(skill.name),
  );
  return match?.[1] ?? skill.settingsEnabled;
}

/** The thread's overrides after one skill is switched, dropping a switch settings already give. */
export function withSkillSwitch(input: {
  readonly current: ThreadToolOverrides | undefined;
  readonly skill: Pick<AgentToolsSkill, "name" | "settingsEnabled">;
  readonly enabled: boolean;
}): ThreadToolOverrides {
  const rest = Object.fromEntries(
    Object.entries(input.current?.skills ?? {}).filter(
      ([name]) => lower(name) !== lower(input.skill.name),
    ),
  );
  const skills =
    input.enabled === input.skill.settingsEnabled
      ? rest
      : { ...rest, [input.skill.name]: input.enabled };
  return (
    normalizeThreadToolOverrides({
      ...(input.current?.mcpServers ? { mcpServers: input.current.mcpServers } : {}),
      skills,
    }) ?? {}
  );
}
