import type { AchievementsSnapshot, AchievementUnlock } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mergeAchievements, newlyEarnedAchievements } from "./achievements.ts";

const unlock = (
  id: string,
  tier: number,
  overrides: Partial<AchievementUnlock> = {},
): AchievementUnlock => ({
  id,
  tier,
  unlockedAt: "2026-12-01T00:00:00.000Z",
  retroactive: false,
  ...overrides,
});

const snapshot = (...unlocks: ReadonlyArray<AchievementUnlock>): AchievementsSnapshot => ({
  unlocks,
  progress: [],
});

describe("mergeAchievements", () => {
  it("takes the best tier of any environment and skips what this build does not know", () => {
    const merged = mergeAchievements([
      snapshot(unlock("token_burn", 1), unlock("from_a_newer_server", 1)),
      snapshot(unlock("token_burn", 2), unlock("token_burn", 9)),
    ]);

    expect(merged.filter((state) => state.tier > 0)).toMatchObject([
      { definition: { id: "token_burn" }, tier: 2 },
    ]);
    expect(merged).toHaveLength(20);
  });
});

describe("newlyEarnedAchievements", () => {
  it("announces only what is new since the previous snapshot and was not found in history", () => {
    const before = snapshot(unlock("thread_fork", 1));
    const after = snapshot(
      unlock("thread_fork", 1),
      unlock("voice_input", 1),
      unlock("peer_linked", 1, { retroactive: true }),
      unlock("from_a_newer_server", 1),
    );

    expect(newlyEarnedAchievements(null, after)).toEqual([]);
    expect(newlyEarnedAchievements(before, after).map((earned) => earned.id)).toEqual([
      "voice_input",
    ]);
  });
});
