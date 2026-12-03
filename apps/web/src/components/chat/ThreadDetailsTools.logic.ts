import type {
  AgentToolsMcpServer,
  OrchestrationV2ThreadShell,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { normalizeThreadToolOverrides } from "@t3tools/shared/agentTools";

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
