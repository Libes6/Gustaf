import { useAtomValue } from "@effect/atom-react";
import {
  mergeAchievements,
  type AchievementState,
  createAchievementEnvironmentAtoms,
} from "@t3tools/client-runtime/state/achievements";
import type { AchievementsSnapshot, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { connectedEnvironmentIdsAtom } from "./presentation";
import { environmentServerConfigsAtom } from "./server";

export const achievementEnvironment = createAchievementEnvironmentAtoms(connectionAtomRuntime);

export interface AchievementsView {
  readonly ids: readonly EnvironmentId[];
  readonly pending: boolean;
  readonly states: readonly AchievementState[];
}

/** Connected environments that serve achievements, merged in catalog order. */
export const achievementsViewAtom = Atom.make((get): AchievementsView => {
  const configs = get(environmentServerConfigsAtom);
  const ids = get(connectedEnvironmentIdsAtom).filter(
    (environmentId) => configs.get(environmentId)?.environment.capabilities.achievements === true,
  );
  const snapshots: AchievementsSnapshot[] = [];
  let pending = false;
  for (const environmentId of ids) {
    const result = get(achievementEnvironment.state({ environmentId, input: {} }));
    const snapshot = AsyncResult.getOrElse(result, () => null);
    if (snapshot) snapshots.push(snapshot);
    else if (result.waiting) pending = true;
  }
  return {
    ids,
    pending: pending && snapshots.length === 0,
    states: mergeAchievements(snapshots),
  };
}).pipe(Atom.withLabel("mobile:achievements"));

export function useAchievementsView(): AchievementsView {
  return useAtomValue(achievementsViewAtom);
}
