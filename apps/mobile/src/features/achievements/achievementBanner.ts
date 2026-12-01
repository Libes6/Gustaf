import type { EarnedAchievement } from "@t3tools/client-runtime/state/achievements";

const announced = new Set<string>();
let queue: EarnedAchievement[] = [];
let current: EarnedAchievement | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function keyOf(earned: EarnedAchievement): string {
  return `${earned.id}:${earned.tier}`;
}

/** One announcement per id and tier for this process, whether or not a banner is shown. */
export function noteEarnedAchievements(
  earned: readonly EarnedAchievement[],
  toastsEnabled: boolean,
): void {
  let queued = false;
  for (const item of earned) {
    const key = keyOf(item);
    if (announced.has(key)) continue;
    announced.add(key);
    if (!toastsEnabled) continue;
    queue.push(item);
    queued = true;
  }
  if (queued && current === null) {
    current = queue.shift() ?? null;
    emit();
  }
}

export function dismissAchievementBanner(): void {
  current = queue.shift() ?? null;
  emit();
}

export function readAchievementBanner(): EarnedAchievement | null {
  return current;
}

export function subscribeAchievementBanner(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetAchievementBannerForTests(): void {
  announced.clear();
  queue = [];
  current = null;
  emit();
}
