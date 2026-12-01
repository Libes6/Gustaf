import { type AchievementsSnapshot, UsageDay, type UsageSummary } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as DeviceService from "../device/DeviceService.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as UsageService from "../usage/UsageService.ts";
import * as AchievementService from "./AchievementService.ts";

const bucket = (day: string, tokens: number): UsageSummary["buckets"][number] => ({
  day: UsageDay.make(day),
  provider: "claude",
  model: "model",
  totals: {
    uncachedInputTokens: 0,
    cachedInputTokens: tokens,
    cacheCreationTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  },
  costUsd: 0,
  cacheSavingsUsd: 0,
  costSource: "modelPriced",
  records: 1,
  unpricedRecords: 0,
  sessions: 1,
});

const buckets = Ref.makeUnsafe<UsageSummary["buckets"]>([]);

const layer = AchievementService.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(UsageService.UsageService)({
        readSummary: (input) =>
          Ref.get(buckets).pipe(
            Effect.map((current) => ({
              contractVersion: 6,
              readAt: "2026-12-01T00:00:00.000Z",
              timeZone: input.timeZone,
              sinceDay: input.sinceDay,
              untilDay: input.untilDay,
              buckets: current,
              sources: [],
              pricing: { status: "cached", source: "test", fetchedAt: null, knownModels: 0 },
              scanDurationMs: 0,
            })),
          ),
      }),
      Layer.mock(Orchestrator.OrchestratorV2)({}),
      Layer.mock(PreviewManager.PreviewManager)({}),
      Layer.mock(DeviceService.DeviceService)({}),
      MilestoneHub.layer,
    ),
  ),
);

const current = AchievementService.AchievementService.pipe(
  Effect.flatMap((service) => Stream.runHead(service.stream)),
  Effect.map(Option.getOrThrow),
);

const unlocked = (snapshot: AchievementsSnapshot) =>
  snapshot.unlocks.map(({ id, tier, retroactive }) => [id, tier, retroactive]);

const linkPeer = SqlClient.SqlClient.pipe(
  Effect.flatMap(
    (sql) => sql`
      INSERT INTO peer_environment_links
        (environment_id, secret_name, label, urls_json, access, linked_at, expires_at)
      VALUES ('peer', 'secret', 'VPS', '[]', 'full', '2026-12-01', '2027-12-01')
    `,
  ),
);

it.effect("marks what history already holds as retroactive and later finds as new", () =>
  Effect.gen(function* () {
    const service = yield* AchievementService.AchievementService;
    yield* Ref.set(buckets, [bucket("2026-11-30", 2e8)]);
    yield* service.checkHistory;
    yield* service.checkUsage;
    expect(unlocked(yield* current)).toEqual([["token_burn", 1, true]]);

    yield* linkPeer;
    yield* Ref.set(buckets, [bucket("2026-11-30", 2e9)]);
    yield* service.checkHistory;
    yield* service.checkUsage;
    yield* service.unlock("voice_input");
    yield* service.unlock("voice_input");

    expect(unlocked(yield* current)).toEqual([
      ["peer_linked", 1, false],
      ["token_burn", 1, true],
      ["token_burn", 2, false],
      ["voice_input", 1, false],
    ]);
    expect((yield* current).progress).toContainEqual({ id: "token_burn", value: 2e9 });
  }).pipe(Effect.provide(layer)),
);

it("counts whole idle days between active days and up to today", () => {
  const { longestIdleDays } = AchievementService;
  expect(longestIdleDays([], "2026-12-01")).toBe(0);
  expect(longestIdleDays(["2026-11-30", "2026-12-01"], "2026-12-01")).toBe(0);
  expect(longestIdleDays(["2026-11-10", "2026-11-01", "2026-11-12"], "2026-11-13")).toBe(8);
  expect(longestIdleDays(["2026-11-01"], "2026-11-09")).toBe(7);
});
