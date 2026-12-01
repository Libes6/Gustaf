import { ACHIEVEMENT_DEFINITIONS, type AchievementId } from "@t3tools/contracts";
import type { AchievementState } from "@t3tools/client-runtime/state/achievements";
import { formatCount, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { describe, expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import { achievementProgressText, achievementRow } from "./achievementDisplay";

function state(
  id: AchievementId,
  patch: Partial<Pick<AchievementState, "tier" | "progress" | "unlockedAt">>,
): AchievementState {
  const definition = ACHIEVEMENT_DEFINITIONS.find((entry) => entry.id === id);
  if (!definition) throw new Error(id);
  return {
    definition,
    tier: 0,
    unlockedAt: null,
    progress: null,
    ...patch,
  };
}

describe("achievement rows", () => {
  it("hides a locked secret and shows progress in the achievement's unit", () => {
    const hidden = achievementRow(state("touch_grass", { progress: 3 }), m);
    expect(hidden).toMatchObject({
      title: "???",
      description: "Hidden achievement",
      progress: null,
      locked: true,
    });

    expect(achievementProgressText(state("polyglot", { progress: 2 }), m)).toBe(
      `${formatCount(2)} of ${formatCount(3)} harnesses`,
    );
    expect(achievementProgressText(state("cache_whisperer", { progress: 40 }), m)).toBe(
      `${formatUsd(40)} of ${formatUsd(100)}`,
    );
    expect(achievementProgressText(state("token_burn", { progress: 2e8 }), m)).toBe(
      `${formatTokens(2e8)} of ${formatTokens(1e8)}`,
    );
    expect(achievementProgressText(state("token_burn", { tier: 1, progress: 2e8 }), m)).toBe(
      `${formatTokens(2e8)} of ${formatTokens(1e9)} for Blast Furnace`,
    );
    expect(achievementProgressText(state("touch_grass", { tier: 1, progress: 9 }), m)).toBe(
      `${formatCount(9)} of ${formatCount(365)} days`,
    );
    expect(achievementProgressText(state("token_burn", { tier: 4, progress: 1e11 }), m)).toBeNull();
  });

  it("names the highest earned token tier and its unlock date", () => {
    const row = achievementRow(
      state("token_burn", {
        tier: 2,
        progress: 2e9,
        unlockedAt: "2026-12-01T00:00:00.000Z",
      }),
      m,
    );
    expect(row.title).toBe("Blast Furnace");
    expect(row.artName).toBe("token_burn-2");
    expect(row.locked).toBe(false);
    expect(row.unlockedOn).toContain("Unlocked ");
    expect(row.progress).toBe(`${formatTokens(2e9)} of ${formatTokens(1e10)} for Meltdown`);
  });
});
