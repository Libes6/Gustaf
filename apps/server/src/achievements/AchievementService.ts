import {
  ACHIEVEMENT_DEFINITIONS,
  AchievementsError,
  type AchievementId,
  type AchievementsSnapshot,
  type OrchestrationV2DomainEvent,
  type RunId,
  type ThreadId,
  UsageDay,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import * as DeviceService from "../device/DeviceService.ts";
import * as McpServerChecks from "../mcpServers/McpServerChecks.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PreviewManager from "../preview/Manager.ts";
import { forkParked } from "../serverActivation.ts";
import * as UsageService from "../usage/UsageService.ts";

// History checks scan whole projections, so bursts of activity share one pass.
const HISTORY_CHECK_SPACING = "30 seconds";
// Catches what changes without an orchestration event: sessions, peer links, scheduled tasks.
const HISTORY_CHECK_INTERVAL = "10 minutes";
// A usage check reads every transcript on the machine.
const USAGE_CHECK_DELAY = "1 minute";
const USAGE_CHECK_INTERVAL = "6 hours";
const USAGE_SINCE_DAY = "2020-01-01";

const ROOM_TO_SPARE_MIN_TOOL_CALLS = 5;
const ROOM_TO_SPARE_MAX_FILL = 0.25;

/** Achievements earned by something happening now, with no history to look back over. */
export type AchievementSignal = Extract<
  AchievementId,
  | "voice_input"
  | "checkpoint_rollback"
  | "device_simulator"
  | "preview_browser"
  | "pr_babysitter"
  | "context_to_spare"
>;

export class AchievementService extends Context.Service<
  AchievementService,
  {
    /** The current snapshot, then one after each change. */
    readonly stream: Stream.Stream<AchievementsSnapshot, AchievementsError>;
    /** Never fails: an achievement must not break the action that earned it. */
    readonly unlock: (id: AchievementSignal) => Effect.Effect<void>;
    readonly checkHistory: Effect.Effect<void>;
    readonly checkUsage: Effect.Effect<void>;
    readonly checkRun: (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
    }) => Effect.Effect<void>;
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/achievements/AchievementService") {}

const definitionOf = (id: AchievementId) =>
  ACHIEVEMENT_DEFINITIONS.find((definition) => definition.id === id)!;

const tierReached = (id: AchievementId, value: number) =>
  definitionOf(id).tiers.filter((threshold) => value >= threshold).length;

/** The most whole days without activity, between two active days or since the last one. */
export function longestIdleDays(activeDays: Iterable<string>, today: string): number {
  const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
  const days = [...new Set(activeDays)].map(dayNumber).sort((a, b) => a - b);
  let longest = 0;
  for (const [index, day] of days.entries()) {
    longest = Math.max(longest, (days[index + 1] ?? dayNumber(today)) - day - 1);
  }
  return longest;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const usage = yield* UsageService.UsageService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const milestones = yield* MilestoneHub.MilestoneHub;
  const previews = yield* PreviewManager.PreviewManager;
  const devices = yield* DeviceService.DeviceService;
  const mcpChecks = yield* McpServerChecks.McpServerChecks;

  const revision = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(revision, (value) => value + 1);
  const historyDirty = yield* Queue.sliding<void>(1);
  const progress = new Map<AchievementId, number>();
  const signalled = new Set<AchievementSignal>();

  const exists = (query: Effect.Effect<ReadonlyArray<unknown>, SqlError>) =>
    query.pipe(Effect.map((rows) => rows.length));
  const count = (query: Effect.Effect<ReadonlyArray<{ readonly value: number }>, SqlError>) =>
    query.pipe(Effect.map((rows) => rows[0]?.value ?? 0));

  /** What the stored history says about each achievement it can answer for. */
  const historyChecks: Partial<Record<AchievementId, Effect.Effect<number, SqlError>>> = {
    mobile_paired: exists(sql`
      SELECT 1 FROM auth_sessions WHERE client_device_type IN ('mobile', 'tablet') LIMIT 1
    `),
    peer_linked: exists(sql`SELECT 1 FROM peer_environment_links LIMIT 1`),
    remote_delegate: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_subagents
      WHERE json_extract(payload_json, '$.remoteChild') IS NOT NULL LIMIT 1
    `),
    guest_share: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_threads
      WHERE json_extract(payload_json, '$.guestShare') IS NOT NULL LIMIT 1
    `),
    cross_harness_delegate: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_subagents AS child
      JOIN orchestration_v2_projection_runs AS run ON run.run_id = child.run_id
      JOIN orchestration_v2_projection_provider_threads AS parent
        ON parent.provider_thread_id = run.provider_thread_id
      WHERE child.origin = 'app_owned' AND child.driver <> parent.driver LIMIT 1
    `),
    provider_handoff: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_context_transfers
      WHERE type = 'provider_handoff'
        AND status IN ('resolved_native', 'resolved_portable', 'consumed')
      LIMIT 1
    `),
    polyglot: count(sql<{ readonly value: number }>`
      SELECT COUNT(DISTINCT provider_thread.driver) AS value
      FROM orchestration_v2_projection_runs AS run
      JOIN orchestration_v2_projection_provider_threads AS provider_thread
        ON provider_thread.provider_thread_id = run.provider_thread_id
      WHERE run.status = 'completed'
    `),
    thread_fork: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_threads
      WHERE json_extract(payload_json, '$.lineage.relationshipToParent') = 'fork'
        AND COALESCE(json_extract(payload_json, '$.lineage.sideChat'), 0) = 0
      LIMIT 1
    `),
    scheduled_task_ran: exists(sql`
      SELECT 1 FROM scheduled_tasks
      WHERE run_count >= 1 AND last_run_status = 'succeeded'
      UNION ALL
      SELECT 1 FROM orchestration_v2_projection_runs AS run
      JOIN orchestration_v2_projection_messages AS message
        ON message.message_id = json_extract(run.payload_json, '$.userMessageId')
      WHERE run.status = 'completed' AND json_extract(message.payload_json, '$.scheduledTaskId') IS NOT NULL
      LIMIT 1
    `),
    worktree_created: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_threads
      WHERE json_extract(payload_json, '$.worktreePath') IS NOT NULL LIMIT 1
    `),
    // Answered from the last checks; nothing here starts a server.
    plugged_in: mcpChecks.cachedStatuses.pipe(
      Effect.map((statuses) => (statuses.some((status) => status.status === "connected") ? 1 : 0)),
    ),
    diet_plan: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_threads AS thread,
        json_each(thread.payload_json, '$.toolOverrides.mcpServers') AS server
      WHERE server.type = 'false'
      LIMIT 1
    `),
    zero_human_edits_pr: exists(sql`
      SELECT 1 FROM orchestration_v2_projection_threads AS thread,
        json_each(thread.payload_json, '$.pullRequests') AS link
      WHERE json_extract(thread.payload_json, '$.worktreePath') IS NOT NULL
        AND json_extract(link.value, '$.source') IN ('created', 'agent')
        AND json_extract(link.value, '$.snapshot.state') = 'merged'
      LIMIT 1
    `),
  };

  const unlockedTiers = (id: AchievementId) =>
    sql<{ readonly tier: number }>`
      SELECT tier FROM achievements_unlocked WHERE achievement_id = ${id}
    `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.tier))));

  const insert = (id: AchievementId, tier: number, retroactive: boolean) =>
    DateTime.now.pipe(
      Effect.flatMap(
        (now) => sql`
          INSERT OR IGNORE INTO achievements_unlocked
            (achievement_id, tier, unlocked_at, retroactive)
          VALUES (${id}, ${tier}, ${DateTime.formatIso(now)}, ${retroactive ? 1 : 0})
          RETURNING tier
        `,
      ),
      Effect.map((rows) => rows.length > 0),
    );

  const maxed = (id: AchievementId) =>
    unlockedTiers(id).pipe(
      Effect.map((tiers) => definitionOf(id).tiers.every((_, index) => tiers.has(index + 1))),
    );

  /** Applies a measured value, announcing only tiers earned after the first check. */
  const settle = Effect.fn("AchievementService.settle")(function* (
    id: AchievementId,
    value: number,
  ) {
    const tiers = yield* unlockedTiers(id);
    const retroactive = !tiers.has(0);
    let dirty = false;
    for (let tier = 1; tier <= tierReached(id, value); tier++) {
      if (!tiers.has(tier)) dirty = (yield* insert(id, tier, retroactive)) || dirty;
    }
    if (retroactive) yield* insert(id, 0, true);
    if (definitionOf(id).tiers[0]! > 1 && progress.get(id) !== value) {
      progress.set(id, value);
      dirty = true;
    }
    if (dirty) yield* changed;
  });

  const logFailure =
    (message: string, annotations: Record<string, unknown> = {}) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.asVoid,
        Effect.catchCause((cause) => Effect.logWarning(message, { ...annotations, cause })),
      );

  const checkHistory = Effect.forEach(
    Object.entries(historyChecks) as ReadonlyArray<
      [AchievementId, Effect.Effect<number, SqlError>]
    >,
    ([id, check]) =>
      Effect.gen(function* () {
        if (yield* maxed(id)) return;
        yield* settle(id, yield* check);
      }).pipe(logFailure("achievement history check failed", { achievement: id })),
    { discard: true },
  );

  const checkUsage = Effect.gen(function* () {
    const ids = ["cache_whisperer", "token_burn", "touch_grass"] as const;
    const pending = yield* Effect.filter(ids, (id) => maxed(id).pipe(Effect.map((done) => !done)));
    if (pending.length === 0) return;
    const now = yield* DateTime.now;
    const today = DateTime.formatIsoDateUtc(now);
    const summary = yield* usage.readSummary({
      sinceDay: UsageDay.make(USAGE_SINCE_DAY),
      untilDay: UsageDay.make(today),
      timeZone: "UTC",
      awaitRefresh: true,
    });
    let tokens = 0;
    let savings = 0;
    const activeDays: Array<string> = [];
    for (const { day, totals, cacheSavingsUsd, records } of summary.buckets) {
      tokens +=
        totals.uncachedInputTokens +
        totals.cachedInputTokens +
        totals.cacheCreationTokens +
        totals.outputTokens;
      savings += cacheSavingsUsd;
      if (records > 0) activeDays.push(day);
    }
    const values = {
      cache_whisperer: savings,
      token_burn: tokens,
      touch_grass: longestIdleDays(activeDays, today),
    };
    // An unread source looks like days off, so idle time is only trusted when all were read.
    const complete = summary.sources.every(
      (source) => source.status === "ok" || source.status === "missing",
    );
    for (const id of pending) {
      if (id === "touch_grass" && !complete) continue;
      yield* settle(id, values[id]);
    }
  }).pipe(logFailure("achievement usage check failed"));

  const unlock: AchievementService["Service"]["unlock"] = Effect.fn("AchievementService.unlock")(
    function* (id) {
      if (signalled.has(id)) return;
      const inserted = yield* insert(id, 1, false);
      signalled.add(id);
      if (inserted) yield* changed;
    },
    (effect, id) => effect.pipe(logFailure("unlocking an achievement failed", { achievement: id })),
  );

  const checkRun: AchievementService["Service"]["checkRun"] = Effect.fn(
    "AchievementService.checkRun",
  )(
    function* ({ threadId, runId }) {
      if (yield* maxed("context_to_spare")) return;
      const [row] = yield* sql<{
        readonly tools: number;
        readonly compactions: number;
        readonly fill: number | null;
      }>`
        SELECT
          (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items
            WHERE run_id = ${runId}
              AND type IN ('command_execution', 'file_change', 'file_search', 'web_search', 'dynamic_tool')
          ) AS tools,
          (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${threadId} AND run_id = ${runId} AND type = 'compaction'
          ) AS compactions,
          (SELECT MAX(
              json_extract(turn.payload_json, '$.tokenUsage.usedTokens') * 1.0
                / NULLIF(json_extract(turn.payload_json, '$.tokenUsage.maxTokens'), 0)
            )
            FROM orchestration_v2_projection_run_attempts AS attempt
            JOIN orchestration_v2_projection_provider_turns AS turn
              ON turn.run_attempt_id = attempt.attempt_id
            WHERE attempt.thread_id = ${threadId} AND attempt.run_id = ${runId}
          ) AS fill
      `;
      if (
        row !== undefined &&
        row.tools >= ROOM_TO_SPARE_MIN_TOOL_CALLS &&
        row.compactions === 0 &&
        row.fill !== null &&
        row.fill < ROOM_TO_SPARE_MAX_FILL
      ) {
        yield* unlock("context_to_spare");
      }
    },
    (effect) => effect.pipe(logFailure("achievement run check failed")),
  );

  // Runs for every domain event, token deltas included; most return before doing anything.
  const handle = (event: OrchestrationV2DomainEvent) => {
    if (event.type === "run.updated") {
      if (event.payload.status !== "completed") return Effect.void;
      return checkRun({ threadId: event.threadId, runId: event.payload.id }).pipe(
        Effect.andThen(Queue.offer(historyDirty, undefined)),
      );
    }
    return event.type.startsWith("thread.") ||
      event.type.startsWith("subagent.") ||
      event.type.startsWith("context-transfer.")
      ? Queue.offer(historyDirty, undefined)
      : Effect.void;
  };

  const snapshot = sql<{
    readonly id: string;
    readonly tier: number;
    readonly unlockedAt: string;
    readonly retroactive: number;
  }>`
    SELECT achievement_id AS id, tier, unlocked_at AS "unlockedAt", retroactive
    FROM achievements_unlocked
    WHERE tier > 0
    ORDER BY achievement_id, tier
  `.pipe(
    Effect.map((rows): AchievementsSnapshot => ({
      unlocks: rows.map((row) => ({ ...row, retroactive: row.retroactive === 1 })),
      progress: [...progress].map(([id, value]) => ({ id, value })),
    })),
    Effect.mapError(
      (cause) => new AchievementsError({ message: "Could not read achievements.", cause }),
    ),
  );

  const stream: AchievementService["Service"]["stream"] = Stream.unwrap(
    // A client connecting is itself news: a phone that just paired should see it now.
    Queue.offer(historyDirty, undefined).pipe(
      Effect.as(SubscriptionRef.changes(revision).pipe(Stream.mapEffect(() => snapshot))),
    ),
  );

  const start: AchievementService["Service"]["start"] = Effect.fn("AchievementService.start")(
    function* () {
      const published = yield* milestones.subscribe();
      const deviceStates = yield* devices.subscribe;
      const watch = <A, E>(
        source: Stream.Stream<A, E>,
        each: (value: A) => Effect.Effect<unknown>,
      ) =>
        forkParked(Stream.runForEach(source, each).pipe(logFailure("achievement stream failed")));

      yield* watch(orchestrator.streamDomainEvents, handle);
      yield* watch(published, (event) =>
        event.type === "pr.watch_wake" ? unlock("pr_babysitter") : Effect.void,
      );
      yield* watch(previews.events, (event) =>
        event.type === "opened" ? unlock("preview_browser") : Effect.void,
      );
      yield* watch(Stream.fromSubscription(deviceStates), (state) =>
        state.sessions.length > 0 ? unlock("device_simulator") : Effect.void,
      );
      yield* forkParked(
        Effect.forever(
          Queue.take(historyDirty).pipe(
            Effect.andThen(checkHistory),
            Effect.andThen(Effect.sleep(HISTORY_CHECK_SPACING)),
          ),
        ),
      );
      yield* forkParked(
        Effect.forever(
          Queue.offer(historyDirty, undefined).pipe(
            Effect.andThen(Effect.sleep(HISTORY_CHECK_INTERVAL)),
          ),
        ),
      );
      yield* forkParked(
        Effect.sleep(USAGE_CHECK_DELAY).pipe(
          Effect.andThen(
            Effect.forever(checkUsage.pipe(Effect.andThen(Effect.sleep(USAGE_CHECK_INTERVAL)))),
          ),
        ),
      );
    },
  );

  return AchievementService.of({ stream, unlock, checkHistory, checkUsage, checkRun, start });
});

export const layer = Layer.effect(AchievementService, make);
