import {
  type EarnedAchievement,
  newlyEarnedAchievements,
} from "@t3tools/client-runtime/state/achievements";
import type { AchievementsSnapshot, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { getClientSettings } from "../../hooks/useSettings";
import {
  achievementEnvironment,
  achievementsCapableEnvironmentIds,
} from "../../state/achievements";
import { environmentPresentations } from "../../state/presentation";

/** Unlocks waiting to be shown, oldest first. */
export const achievementAnnouncementsAtom = Atom.make<ReadonlyArray<EarnedAchievement>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-achievements:announcements"),
);

/**
 * Queues unlocks that arrive after an environment's first snapshot this session.
 * The same id and tier is announced once, whichever environment reports it.
 */
export function startAchievementAnnouncements(registry: AtomRegistry.AtomRegistry): () => void {
  const previous = new Map<EnvironmentId, AchievementsSnapshot>();
  const announced = new Set<string>();
  const watched = new Map<EnvironmentId, () => void>();

  const watch = (environmentId: EnvironmentId) => {
    const atom = achievementEnvironment.state({ environmentId, input: {} });
    return registry.subscribe(
      atom,
      (result) => {
        if (!AsyncResult.isSuccess(result)) return;
        const prior = previous.get(environmentId) ?? null;
        previous.set(environmentId, result.value);
        if (!getClientSettings().achievementToastsEnabled) return;
        const earned = newlyEarnedAchievements(prior, result.value).filter((unlock) => {
          const key = `${unlock.id}:${unlock.tier}`;
          if (announced.has(key)) return false;
          announced.add(key);
          return true;
        });
        if (earned.length > 0) {
          registry.update(achievementAnnouncementsAtom, (queue) => [...queue, ...earned]);
        }
      },
      { immediate: true },
    );
  };

  const sync = () => {
    const ids = new Set(
      achievementsCapableEnvironmentIds(registry.get(environmentPresentations.presentationsAtom)),
    );
    for (const [environmentId, unsubscribe] of watched) {
      if (ids.has(environmentId)) continue;
      unsubscribe();
      watched.delete(environmentId);
    }
    for (const environmentId of ids) {
      if (!watched.has(environmentId)) watched.set(environmentId, watch(environmentId));
    }
  };

  const unsubscribePresentations = registry.subscribe(
    environmentPresentations.presentationsAtom,
    sync,
    { immediate: true },
  );
  return () => {
    unsubscribePresentations();
    for (const unsubscribe of watched.values()) unsubscribe();
    watched.clear();
  };
}
