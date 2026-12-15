import type { ThreadGroup } from "@t3tools/contracts";

type GroupedThread = {
  readonly group?: ThreadGroup | null | undefined;
};

/** Pulls members of one group together, keeping the place of the first member. */
export function clusterThreadsByGroup<T extends GroupedThread>(
  threads: readonly T[],
  enabled: boolean,
): readonly T[] {
  if (!enabled) return threads;
  const groups = new Map<string, T[]>();
  const ordered: T[][] = [];
  for (const thread of threads) {
    const id = thread.group?.id;
    const existing = id ? groups.get(id) : undefined;
    if (existing) {
      existing.push(thread);
      continue;
    }
    const members = [thread];
    if (id) groups.set(id, members);
    ordered.push(members);
  }
  return ordered.flat();
}
