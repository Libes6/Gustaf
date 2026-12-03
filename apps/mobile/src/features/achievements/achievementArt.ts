import type { ImageSource } from "expo-image";

/**
 * Metro bundles these as assets and Expo Image decodes them on iOS and Android. The keys are `achievementArtName` results.
 */
const ACHIEVEMENT_ART = {
  cache_whisperer: require("../../../../../assets/achievements/cache_whisperer.svg"),
  checkpoint_rollback: require("../../../../../assets/achievements/checkpoint_rollback.svg"),
  context_to_spare: require("../../../../../assets/achievements/context_to_spare.svg"),
  cross_harness_delegate: require("../../../../../assets/achievements/cross_harness_delegate.svg"),
  device_simulator: require("../../../../../assets/achievements/device_simulator.svg"),
  diet_plan: require("../../../../../assets/achievements/diet_plan.svg"),
  guest_share: require("../../../../../assets/achievements/guest_share.svg"),
  mobile_paired: require("../../../../../assets/achievements/mobile_paired.svg"),
  peer_linked: require("../../../../../assets/achievements/peer_linked.svg"),
  plugged_in: require("../../../../../assets/achievements/plugged_in.svg"),
  polyglot: require("../../../../../assets/achievements/polyglot.svg"),
  pr_babysitter: require("../../../../../assets/achievements/pr_babysitter.svg"),
  preview_browser: require("../../../../../assets/achievements/preview_browser.svg"),
  provider_handoff: require("../../../../../assets/achievements/provider_handoff.svg"),
  remote_delegate: require("../../../../../assets/achievements/remote_delegate.svg"),
  scheduled_task_ran: require("../../../../../assets/achievements/scheduled_task_ran.svg"),
  thread_fork: require("../../../../../assets/achievements/thread_fork.svg"),
  "token_burn-1": require("../../../../../assets/achievements/token_burn-1.svg"),
  "token_burn-2": require("../../../../../assets/achievements/token_burn-2.svg"),
  "token_burn-3": require("../../../../../assets/achievements/token_burn-3.svg"),
  "token_burn-4": require("../../../../../assets/achievements/token_burn-4.svg"),
  touch_grass: require("../../../../../assets/achievements/touch_grass.svg"),
  voice_input: require("../../../../../assets/achievements/voice_input.svg"),
  worktree_created: require("../../../../../assets/achievements/worktree_created.svg"),
  zero_human_edits_pr: require("../../../../../assets/achievements/zero_human_edits_pr.svg"),
} as const satisfies Record<string, ImageSource>;

export function achievementArtSource(artName: string): ImageSource {
  return artName in ACHIEVEMENT_ART
    ? ACHIEVEMENT_ART[artName as keyof typeof ACHIEVEMENT_ART]
    : ACHIEVEMENT_ART.mobile_paired;
}
