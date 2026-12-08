import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

export async function resolveWearSession<
  T extends { id: ThreadId; environmentId: EnvironmentId; archivedAt: string | null },
>(
  request: { environment: string; thread: string },
  listed: readonly T[],
  environments: readonly { environmentId: EnvironmentId; isEnabled: boolean }[],
  load: (id: EnvironmentId) => Promise<readonly T[] | null>,
): Promise<T | undefined> {
  const env = environments.find(
    (env) => env.isEnabled && env.environmentId === request.environment,
  );
  if (!env) return undefined;
  const matches = (thread: T) =>
    thread.environmentId === env.environmentId &&
    thread.id === request.thread &&
    !thread.archivedAt;
  return listed.find(matches) ?? (await load(env.environmentId))?.find(matches);
}
