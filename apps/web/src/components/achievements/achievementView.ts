import {
  achievementArtName,
  type AchievementState,
} from "@t3tools/client-runtime/state/achievements";
import { GUIDE_CATALOG, type Guide, type GuideId } from "@t3tools/client-runtime/state/guides";
import { type AchievementCategory, type AchievementId } from "@t3tools/contracts";

export type AchievementSettingsRoute =
  | "/settings/connections"
  | "/settings/providers"
  | "/settings/scheduled-tasks"
  | "/settings/voice";

const guides: readonly Guide[] = GUIDE_CATALOG;

const SETTINGS_ROUTE: Partial<Record<AchievementId, AchievementSettingsRoute>> = {
  mobile_paired: "/settings/connections",
  peer_linked: "/settings/connections",
  remote_delegate: "/settings/connections",
  voice_input: "/settings/voice",
  cross_harness_delegate: "/settings/providers",
  provider_handoff: "/settings/providers",
  polyglot: "/settings/providers",
  scheduled_task_ran: "/settings/scheduled-tasks",
};

export type AchievementProgressUnit = "harnesses" | "usd" | "tokens" | "days";

const PROGRESS_UNIT: Partial<Record<AchievementId, AchievementProgressUnit>> = {
  polyglot: "harnesses",
  cache_whisperer: "usd",
  token_burn: "tokens",
  touch_grass: "days",
};

export interface AchievementCardModel {
  readonly id: AchievementId;
  readonly category: AchievementCategory;
  readonly locked: boolean;
  readonly secret: boolean;
  /** Tier whose title and art to show. Secret locked cards have none. */
  readonly shownTier: number;
  readonly artName: string | null;
  readonly unlockedAt: string | null;
  readonly progress: {
    readonly unit: AchievementProgressUnit;
    readonly value: number;
    readonly goal: number;
  } | null;
  readonly guideId: GuideId | null;
  readonly tryIt: AchievementSettingsRoute | null;
}

export function achievementCardModel(state: AchievementState): AchievementCardModel {
  const locked = state.tier === 0;
  const secret = locked && state.definition.secret === true;
  const shownTier = Math.max(state.tier, 1);
  const goal =
    state.tier < state.definition.tiers.length ? state.definition.tiers[state.tier]! : null;
  const unit = PROGRESS_UNIT[state.definition.id] ?? null;
  return {
    id: state.definition.id,
    category: state.definition.category,
    locked,
    secret,
    shownTier,
    artName: secret ? null : achievementArtName(state.definition.id, shownTier),
    unlockedAt: locked ? null : state.unlockedAt,
    progress:
      !secret && unit !== null && state.progress !== null && goal !== null
        ? { unit, value: state.progress, goal }
        : null,
    guideId:
      locked && !secret
        ? (guides.find((guide) => guide.achievementId === state.definition.id)?.id ?? null)
        : null,
    tryIt: locked && !secret ? (SETTINGS_ROUTE[state.definition.id] ?? null) : null,
  };
}

export interface AchievementGroup {
  readonly category: AchievementCategory;
  readonly cards: readonly AchievementCardModel[];
}

export function achievementGroups(
  states: readonly AchievementState[],
): readonly AchievementGroup[] {
  const groups: Array<{ category: AchievementCategory; cards: AchievementCardModel[] }> = [];
  for (const state of states) {
    const card = achievementCardModel(state);
    const last = groups.at(-1);
    if (last === undefined || last.category !== card.category)
      groups.push({ category: card.category, cards: [card] });
    else last.cards.push(card);
  }
  return groups;
}

export function unlockedAchievementCount(states: readonly AchievementState[]): number {
  return states.filter((state) => state.tier > 0).length;
}
