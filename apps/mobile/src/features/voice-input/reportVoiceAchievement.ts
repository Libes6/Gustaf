import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";

import { appAtomRegistry } from "../../state/atom-registry";
import { achievementEnvironment } from "../../state/achievements";
import { serverEnvironment } from "../../state/server";

/** Fire-and-forget. A missing capability or a failed report never rejects dictation. */
export function reportVoiceAchievement(environmentId: EnvironmentId | null | undefined): void {
  if (!environmentId) return;
  try {
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.achievements !== true) return;
    void runAtomCommand(
      appAtomRegistry,
      achievementEnvironment.report,
      { environmentId, input: { signal: "voice_input" } },
      { reportFailure: false, reportDefect: false },
    ).catch((error: unknown) => {
      console.error("[voice] achievement report failed", error);
    });
  } catch (error) {
    console.error("[voice] achievement report failed", error);
  }
}
