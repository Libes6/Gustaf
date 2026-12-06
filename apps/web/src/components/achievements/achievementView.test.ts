import { mergeAchievements } from "@t3tools/client-runtime/state/achievements";
import { describe, expect, it } from "vite-plus/test";

import { achievementCardModel, achievementGroups } from "./achievementView";

const states = (
  unlocks: ReadonlyArray<readonly [string, number]> = [],
  progress: ReadonlyArray<readonly [string, number]> = [],
) =>
  mergeAchievements([
    {
      unlocks: unlocks.map(([id, tier]) => ({
        id,
        tier,
        unlockedAt: "2026-12-01T00:00:00.000Z",
        retroactive: false,
      })),
      progress: progress.map(([id, value]) => ({ id, value })),
    },
  ]);

const card = (id: string, ...args: Parameters<typeof states>) =>
  achievementCardModel(states(...args).find((state) => state.definition.id === id)!);

describe("achievement cards", () => {
  it("gives nothing away about a locked secret", () => {
    expect(card("touch_grass", [], [["touch_grass", 3]])).toMatchObject({
      secret: true,
      artName: null,
      progress: null,
      tryIt: null,
      guideId: null,
    });
    expect(card("touch_grass", [["touch_grass", 1]]).secret).toBe(false);
  });

  it("links to a guide only for a locked achievement with a guide", () => {
    expect(card("mobile_paired").guideId).toBe("phone");
    expect(card("mobile_paired", [["mobile_paired", 1]]).guideId).toBeNull();
    expect(card("voice_input").guideId).toBeNull();
  });

  it("shows the earned token tier and what the next one takes", () => {
    expect(card("token_burn", [["token_burn", 2]], [["token_burn", 3e9]])).toMatchObject({
      artName: "token_burn-2",
      progress: { unit: "tokens", value: 3e9, goal: 1e10 },
    });
    expect(card("token_burn", [["token_burn", 4]], [["token_burn", 2e11]]).progress).toBeNull();
  });

  it("keeps the catalog's categories together and in order", () => {
    expect(achievementGroups(states()).map((group) => group.category)).toEqual([
      "connections",
      "agents",
      "tools",
      "craft",
    ]);
  });
});
