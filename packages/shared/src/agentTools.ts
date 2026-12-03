import type {
  DisabledSkills,
  DisabledSkillsProjectOverride,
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
