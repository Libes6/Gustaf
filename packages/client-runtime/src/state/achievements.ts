import {
  ACHIEVEMENT_DEFINITIONS,
  type AchievementCategory,
  type AchievementDefinition,
  type AchievementId,
  type AchievementsSnapshot,
  type AchievementUnlock,
  WS_METHODS,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createAchievementEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Only for environments whose `capabilities.achievements` is set. */
    state: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:achievements:state",
      tag: WS_METHODS.achievementsSubscribe,
    }),
    report: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:achievements:report",
      tag: WS_METHODS.achievementsReport,
    }),
  };
}

interface AchievementCopy {
  readonly title: string;
  readonly description: string;
}

const CATEGORY_TITLES: Record<AchievementCategory, string> = {
  connections: msg("Connections"),
  agents: msg("Agents and threads"),
  tools: msg("Automation and tools"),
  craft: msg("Craft and tokens"),
};

/** One entry per tier. The strings are translation sources; resolve them with `m()`. */
const COPY: Record<AchievementId, readonly [AchievementCopy, ...ReadonlyArray<AchievementCopy>]> = {
  mobile_paired: [
    {
      title: msg("Pocket Pilot"),
      description: msg("Pair your phone with Gustaf and run your agents from it."),
    },
  ],
  peer_linked: [
    {
      title: msg("Second Brain"),
      description: msg("Link a second environment: another computer or a VPS."),
    },
  ],
  remote_delegate: [
    {
      title: msg("Offloaded"),
      description: msg("Delegate a task to an agent on another machine."),
    },
  ],
  guest_share: [{ title: msg("Open Door"), description: msg("Share a thread with a guest link.") }],
  voice_input: [
    { title: msg("Hands-Free"), description: msg("Dictate a prompt with your voice.") },
  ],
  cross_harness_delegate: [
    {
      title: msg("Cross-Pollinator"),
      description: msg("Delegate a task from one harness to another, such as Claude to Codex."),
    },
  ],
  provider_handoff: [
    {
      title: msg("Baton Pass"),
      description: msg("Switch providers mid-thread and carry the context over."),
    },
  ],
  polyglot: [
    {
      title: msg("Polyglot"),
      description: msg("Complete runs with three or more different harnesses."),
    },
  ],
  checkpoint_rollback: [
    {
      title: msg("Time Traveler"),
      description: msg("Roll a thread back to a checkpoint, files included."),
    },
  ],
  thread_fork: [
    {
      title: msg("Parallel Universe"),
      description: msg("Fork a thread and try a different approach."),
    },
  ],
  scheduled_task_ran: [
    {
      title: msg("Set It & Forget It"),
      description: msg("Schedule a task and let it run successfully."),
    },
  ],
  device_simulator: [
    {
      title: msg("Mobile Lab"),
      description: msg("Open an iOS Simulator or Android Emulator in the Device panel."),
    },
  ],
  preview_browser: [
    {
      title: msg("Live Preview"),
      description: msg("Open the built-in browser you share with your agent."),
    },
  ],
  worktree_created: [
    { title: msg("Sandboxed"), description: msg("Start a thread in its own git worktree.") },
  ],
  plugged_in: [
    {
      title: msg("Plugged In"),
      description: msg("Connect an MCP server and give your agents its tools."),
    },
  ],
  diet_plan: [
    {
      title: msg("Diet Plan"),
      description: msg("Switch off an MCP server for a single thread to keep its context lean."),
    },
  ],
  pr_babysitter: [
    {
      title: msg("PR Babysitter"),
      description: msg("Watch a pull request and let an event on it wake your agent."),
    },
  ],
  zero_human_edits_pr: [
    {
      title: msg("Zero Human Edits"),
      description: msg("Merge a pull request your agent opened from its own worktree."),
    },
  ],
  context_to_spare: [
    {
      title: msg("Room to Spare"),
      description: msg(
        "Finish a run with 5 or more tool calls, using under 25% of the context window and no compaction.",
      ),
    },
  ],
  cache_whisperer: [
    { title: msg("Cache Whisperer"), description: msg("Save $100 through prompt caching.") },
  ],
  token_burn: [
    { title: msg("Stoker"), description: msg("Burn 100 million tokens.") },
    { title: msg("Blast Furnace"), description: msg("Burn 1 billion tokens.") },
    { title: msg("Meltdown"), description: msg("Burn 10 billion tokens.") },
    { title: msg("Outburned Theo"), description: msg("Burn 100 billion tokens.") },
  ],
  touch_grass: [
    { title: msg("Touch Grass"), description: msg("Go 7 days in a row without running a model.") },
    { title: msg("Monk Mode"), description: msg("Go a whole year without running a model.") },
  ],
};

export function achievementCategoryTitle(category: AchievementCategory) {
  return CATEGORY_TITLES[category];
}

/** Copy for a tier (1-based), clamped, so a locked achievement asks for tier 1. */
export function achievementCopy(id: AchievementId, tier: number): AchievementCopy {
  const tiers = COPY[id];
  return tiers[Math.min(Math.max(tier, 1), tiers.length) - 1]!;
}

/** The file in `assets/achievements`, without extension. Only token tiers have their own art. */
export function achievementArtName(id: AchievementId, tier: number): string {
  return id === "token_burn" ? `${id}-${Math.min(Math.max(tier, 1), 4)}` : id;
}

export interface AchievementState {
  readonly definition: AchievementDefinition;
  /** Highest unlocked tier; 0 while locked. */
  readonly tier: number;
  readonly unlockedAt: string | null;
  /** Measured toward the next tier, for counted achievements. */
  readonly progress: number | null;
}

/** Every catalog entry in order, unlocked if any environment unlocked it. */
export function mergeAchievements(
  snapshots: ReadonlyArray<AchievementsSnapshot>,
): ReadonlyArray<AchievementState> {
  const unlocks = snapshots.flatMap((snapshot) => snapshot.unlocks);
  const progress = snapshots.flatMap((snapshot) => snapshot.progress);
  return ACHIEVEMENT_DEFINITIONS.map((definition: AchievementDefinition) => {
    const own = unlocks.filter(
      (unlock) => unlock.id === definition.id && unlock.tier <= definition.tiers.length,
    );
    const tier = Math.max(0, ...own.map((unlock) => unlock.tier));
    const values = progress.filter((entry) => entry.id === definition.id);
    return {
      definition,
      tier,
      // The first time this tier was earned anywhere.
      unlockedAt:
        own
          .filter((unlock) => unlock.tier === tier)
          .map((unlock) => unlock.unlockedAt)
          .sort()[0] ?? null,
      // Environments can share transcripts, so their counts are not added up.
      progress: values.length === 0 ? null : Math.max(...values.map((entry) => entry.value)),
    };
  });
}

export interface EarnedAchievement extends AchievementUnlock {
  readonly id: AchievementId;
}

const isKnownUnlock = (unlock: AchievementUnlock): unlock is EarnedAchievement =>
  ACHIEVEMENT_DEFINITIONS.some(
    (definition) => definition.id === unlock.id && unlock.tier <= definition.tiers.length,
  );

/**
 * What to announce when one environment's snapshot changes. The first snapshot of a session and
 * unlocks found in history are never announced.
 */
export function newlyEarnedAchievements(
  previous: AchievementsSnapshot | null,
  next: AchievementsSnapshot,
): ReadonlyArray<EarnedAchievement> {
  if (previous === null) return [];
  return next.unlocks
    .filter(isKnownUnlock)
    .filter(
      (unlock) =>
        !unlock.retroactive &&
        !previous.unlocks.some((old) => old.id === unlock.id && old.tier === unlock.tier),
    );
}
