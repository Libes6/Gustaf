import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentPresentation } from "@t3tools/client-runtime/connection";
import {
  mergeAchievements,
  type AchievementState,
  createAchievementEnvironmentAtoms,
} from "@t3tools/client-runtime/state/achievements";
import type { AchievementsSnapshot, EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";

export const achievementEnvironment = createAchievementEnvironmentAtoms(connectionAtomRuntime);

export function achievementsCapableEnvironmentIds(
  presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>,
): ReadonlyArray<EnvironmentId> {
  const ids: EnvironmentId[] = [];
  for (const [environmentId, presentation] of presentations) {
    if (
      presentation.connection.phase === "connected" &&
      presentation.serverConfig?.environment.capabilities.achievements === true
    ) {
      ids.push(environmentId);
    }
  }
  return ids;
}

const mergedAchievementsAtom = Atom.make((get): readonly AchievementState[] | null => {
  const presentations = get(environmentPresentations.presentationsAtom);
  const ids = achievementsCapableEnvironmentIds(presentations);
  if (ids.length === 0) return mergeAchievements([]);
  const snapshots: AchievementsSnapshot[] = [];
  let pending = false;
  for (const environmentId of ids) {
    const result = get(achievementEnvironment.state({ environmentId, input: {} }));
    if (AsyncResult.isSuccess(result)) snapshots.push(result.value);
    else if (!AsyncResult.isFailure(result)) pending = true;
  }
  if (snapshots.length === 0 && pending) return null;
  return mergeAchievements(snapshots);
}).pipe(Atom.withLabel("web-achievements:merged"));

export function useAchievementsAvailable(): boolean {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return achievementsCapableEnvironmentIds(presentations).length > 0;
}

export function useMergedAchievements(): readonly AchievementState[] | null {
  return useAtomValue(mergedAchievementsAtom);
}

/** Voice input can be transcribed without the server seeing it, so the client says it happened. */
export function reportVoiceAchievement(environmentId: EnvironmentId): void {
  const presentation = appAtomRegistry.get(
    environmentPresentations.presentationAtom(environmentId),
  );
  if (presentation?.serverConfig?.environment.capabilities.achievements !== true) return;
  void runAtomCommand(
    appAtomRegistry,
    achievementEnvironment.report,
    { environmentId, input: { signal: "voice_input" } },
    { reportFailure: false },
  );
}
