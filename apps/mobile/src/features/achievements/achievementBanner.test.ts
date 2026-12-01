import type { EarnedAchievement } from "@t3tools/client-runtime/state/achievements";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  dismissAchievementBanner,
  noteEarnedAchievements,
  readAchievementBanner,
  resetAchievementBannerForTests,
} from "./achievementBanner";

const earned = (id: EarnedAchievement["id"], tier: number): EarnedAchievement => ({
  id,
  tier,
  unlockedAt: "2026-12-01T00:00:00.000Z",
  retroactive: false,
});

describe("achievement banner", () => {
  beforeEach(() => resetAchievementBannerForTests());

  it("shows each id and tier once per session and keeps the next one queued", () => {
    noteEarnedAchievements([earned("voice_input", 1), earned("thread_fork", 1)], true);
    expect(readAchievementBanner()?.id).toBe("voice_input");
    noteEarnedAchievements([earned("voice_input", 1)], true);
    dismissAchievementBanner();
    expect(readAchievementBanner()?.id).toBe("thread_fork");
    dismissAchievementBanner();
    expect(readAchievementBanner()).toBeNull();
  });

  it("remembers an unlock while toasts are off so turning them on does not replay it", () => {
    noteEarnedAchievements([earned("peer_linked", 1)], false);
    expect(readAchievementBanner()).toBeNull();
    noteEarnedAchievements([earned("peer_linked", 1)], true);
    expect(readAchievementBanner()).toBeNull();
  });
});
