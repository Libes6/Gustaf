import {
  achievementArtName,
  achievementCategoryTitle,
  achievementCopy,
  type AchievementState,
} from "@t3tools/client-runtime/state/achievements";
import { ACHIEVEMENT_DEFINITIONS, type AchievementCategory } from "@t3tools/contracts";
import { formatCount, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export const ACHIEVEMENT_TOTAL = ACHIEVEMENT_DEFINITIONS.length;

export function achievementUnlockedCount(states: readonly AchievementState[]): number {
  return states.reduce((count, state) => count + (state.tier > 0 ? 1 : 0), 0);
}

export interface AchievementRowModel {
  readonly id: string;
  readonly artName: string;
  readonly locked: boolean;
  readonly title: string;
  readonly description: string;
  readonly progress: string | null;
  readonly unlockedOn: string | null;
}

export function achievementGroups(
  states: readonly AchievementState[],
  resolve: MessageResolver,
): ReadonlyArray<{
  readonly category: AchievementCategory;
  readonly title: string;
  readonly rows: readonly AchievementRowModel[];
}> {
  const groups: Array<{
    category: AchievementCategory;
    title: string;
    rows: AchievementRowModel[];
  }> = [];
  for (const state of states) {
    const category = state.definition.category;
    const row = achievementRow(state, resolve);
    const last = groups.at(-1);
    if (last?.category === category) last.rows.push(row);
    else groups.push({ category, title: resolve(achievementCategoryTitle(category)), rows: [row] });
  }
  return groups;
}

export function achievementRow(
  state: AchievementState,
  resolve: MessageResolver,
): AchievementRowModel {
  const secretLocked = state.definition.secret === true && state.tier === 0;
  const shownTier = Math.max(state.tier, 1);
  const copy = achievementCopy(state.definition.id, shownTier);
  return {
    id: state.definition.id,
    artName: achievementArtName(state.definition.id, shownTier),
    locked: state.tier === 0,
    title: secretLocked ? "???" : resolve(copy.title),
    description: secretLocked ? resolve(msg("Hidden achievement")) : resolve(copy.description),
    progress: secretLocked ? null : achievementProgressText(state, resolve),
    unlockedOn:
      state.tier > 0 && state.unlockedAt
        ? resolve(
            msg("Unlocked {date}", {
              date: unlockDate(state.unlockedAt),
              $context: "achievement unlock date",
            }),
          )
        : null,
  };
}

export function achievementProgressText(
  state: AchievementState,
  resolve: MessageResolver,
): string | null {
  if (state.progress === null) return null;
  const next = state.definition.tiers[state.tier];
  if (next === undefined) return null;
  const value = state.progress;
  switch (state.definition.id) {
    case "cache_whisperer":
      return resolve(
        msg("{saved} of {goal}", {
          saved: formatUsd(value),
          goal: formatUsd(next),
          $context: "achievement progress, dollars saved by prompt caching",
        }),
      );
    case "token_burn": {
      const burned = formatTokens(value);
      const goal = formatTokens(next);
      if (state.tier === 0) {
        return resolve(
          msg("{burned} of {goal}", {
            burned,
            goal,
            $context: "achievement progress, tokens burned",
          }),
        );
      }
      return resolve(
        msg("{burned} of {goal} for {tier}", {
          burned,
          goal,
          tier: resolve(achievementCopy("token_burn", state.tier + 1).title),
          $context: "achievement progress, tokens burned toward the next tier",
        }),
      );
    }
    case "touch_grass":
      return resolve(
        msg("{days} of {goal} days", {
          days: formatCount(value),
          goal: formatCount(next),
          $context: "achievement progress, days without running a model",
        }),
      );
    case "polyglot":
      return resolve(
        msg("{count} of {goal} harnesses", {
          count: formatCount(value),
          goal: formatCount(next),
          $context: "achievement progress, harnesses used",
        }),
      );
    default:
      return null;
  }
}

function unlockDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, { dateStyle: "medium" });
}
