import * as Schema from "effect/Schema";

import { IsoDateTime, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export type AchievementCategory = "connections" | "agents" | "tools" | "craft";

interface AchievementDefinitionShape {
  readonly id: string;
  readonly category: AchievementCategory;
  /** Ascending thresholds, one per tier. Most achievements have one tier with threshold 1. */
  readonly tiers: ReadonlyArray<number>;
  /** Shown as unknown until unlocked. */
  readonly secret?: boolean;
}

/**
 * The catalog, in display order. Adding one takes an entry here, a condition in the server's
 * AchievementService, its copy in client-runtime and its art in `assets/achievements`.
 * Ids are stored and sent as plain strings, so older peers skip ones they do not know.
 */
export const ACHIEVEMENT_DEFINITIONS = [
  { id: "mobile_paired", category: "connections", tiers: [1] },
  { id: "peer_linked", category: "connections", tiers: [1] },
  { id: "remote_delegate", category: "connections", tiers: [1] },
  { id: "guest_share", category: "connections", tiers: [1] },
  { id: "voice_input", category: "connections", tiers: [1] },
  { id: "cross_harness_delegate", category: "agents", tiers: [1] },
  { id: "provider_handoff", category: "agents", tiers: [1] },
  { id: "polyglot", category: "agents", tiers: [3] },
  { id: "checkpoint_rollback", category: "agents", tiers: [1] },
  { id: "thread_fork", category: "agents", tiers: [1] },
  { id: "scheduled_task_ran", category: "tools", tiers: [1] },
  { id: "device_simulator", category: "tools", tiers: [1] },
  { id: "preview_browser", category: "tools", tiers: [1] },
  { id: "worktree_created", category: "tools", tiers: [1] },
  { id: "plugged_in", category: "tools", tiers: [1] },
  { id: "diet_plan", category: "tools", tiers: [1] },
  { id: "pr_babysitter", category: "tools", tiers: [1] },
  { id: "zero_human_edits_pr", category: "craft", tiers: [1] },
  { id: "context_to_spare", category: "craft", tiers: [1] },
  /** Dollars saved by prompt caching. */
  { id: "cache_whisperer", category: "craft", tiers: [100] },
  /** Tokens, cache reads and writes included. */
  { id: "token_burn", category: "craft", tiers: [1e8, 1e9, 1e10, 1e11] },
  /** Whole days in a row without running a model. */
  { id: "touch_grass", category: "craft", tiers: [7, 365], secret: true },
] as const satisfies ReadonlyArray<AchievementDefinitionShape>;

export type AchievementId = (typeof ACHIEVEMENT_DEFINITIONS)[number]["id"];

export interface AchievementDefinition extends AchievementDefinitionShape {
  readonly id: AchievementId;
}

export const AchievementUnlock = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** 1-based index into the definition's tiers. */
  tier: PositiveInt,
  unlockedAt: IsoDateTime,
  /** Found in existing history rather than just earned; clients do not announce it. */
  retroactive: Schema.Boolean,
});
export type AchievementUnlock = typeof AchievementUnlock.Type;

/** How far along a counted achievement is, in the unit of its thresholds. */
export const AchievementProgress = Schema.Struct({
  id: TrimmedNonEmptyString,
  value: Schema.Number,
});
export type AchievementProgress = typeof AchievementProgress.Type;

export const AchievementsSnapshot = Schema.Struct({
  unlocks: Schema.Array(AchievementUnlock),
  progress: Schema.Array(AchievementProgress),
});
export type AchievementsSnapshot = typeof AchievementsSnapshot.Type;

/** Things only a client sees happen, such as voice input transcribed on the device. */
export const AchievementReportInput = Schema.Struct({
  signal: Schema.Literals(["voice_input"]),
});
export type AchievementReportInput = typeof AchievementReportInput.Type;

export class AchievementsError extends Schema.TaggedError<AchievementsError>()(
  "AchievementsError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}
