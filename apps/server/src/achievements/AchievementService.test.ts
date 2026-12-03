import {
  type AchievementId,
  type AchievementsSnapshot,
  EnvironmentId,
  EventId,
  GuestShareId,
  McpServerId,
  type McpServerStatus,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ContextTransferId,
  ThreadId,
  TurnItemId,
  UsageDay,
  type UsageSummary,
  type OrchestrationV2DomainEvent,
  type ThreadPullRequestLink,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import * as DeviceService from "../device/DeviceService.ts";
import * as McpServerChecks from "../mcpServers/McpServerChecks.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as UsageService from "../usage/UsageService.ts";
import * as AchievementService from "./AchievementService.ts";

const providerInstanceId = ProviderInstanceId.make("codex");
const claudeInstanceId = ProviderInstanceId.make("claude");
const driverCodex = ProviderDriverKind.make("codex");
const driverClaude = ProviderDriverKind.make("claude");
const at = DateTime.makeUnsafe(Date.UTC(2026, 12, 1, 12, 0, 0));

const bucket = (
  day: string,
  tokens: number,
  cacheSavingsUsd = 0,
): UsageSummary["buckets"][number] => ({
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
  cacheSavingsUsd,
  costSource: "modelPriced",
  records: 1,
  unpricedRecords: 0,
  sessions: 1,
});

const buckets = Ref.makeUnsafe<UsageSummary["buckets"]>([]);
const usageSources = Ref.makeUnsafe<UsageSummary["sources"]>([]);

const usageMock = Layer.mock(UsageService.UsageService)({
  readSummary: (input) =>
    Effect.gen(function* () {
      const current = yield* Ref.get(buckets);
      const sources = yield* Ref.get(usageSources);
      return {
        contractVersion: 6,
        readAt: "2026-12-01T00:00:00.000Z",
        timeZone: input.timeZone,
        sinceDay: input.sinceDay,
        untilDay: input.untilDay,
        buckets: current,
        sources,
        pricing: { status: "cached", source: "test", fetchedAt: null, knownModels: 0 },
        scanDurationMs: 0,
      };
    }),
});

const mcpStatuses = Ref.makeUnsafe<ReadonlyArray<McpServerStatus>>([]);

const serviceMocks = Layer.mergeAll(
  usageMock,
  Layer.mock(McpServerChecks.McpServerChecks)({ cachedStatuses: Ref.get(mcpStatuses) }),
  Layer.mock(Orchestrator.OrchestratorV2)({}),
  Layer.mock(PreviewManager.PreviewManager)({}),
  Layer.mock(DeviceService.DeviceService)({}),
  MilestoneHub.layer,
);

const database = Layer.fresh(SqlitePersistence.layerMemory);

const layer = AchievementService.layer.pipe(
  Layer.provideMerge(database),
  Layer.provide(serviceMocks),
);

const layerWithProjections = Layer.mergeAll(ProjectionStore.layer, AchievementService.layer).pipe(
  Layer.provideMerge(database),
  Layer.provide(serviceMocks),
);

const current = AchievementService.AchievementService.pipe(
  Effect.flatMap((service) => Stream.runHead(service.stream)),
  Effect.map(Option.getOrThrow),
);

const unlocked = (snapshot: AchievementsSnapshot) =>
  snapshot.unlocks.map(({ id, tier, retroactive }) => [id, tier, retroactive]);

const hasUnlock = (snapshot: AchievementsSnapshot, id: AchievementId) =>
  snapshot.unlocks.some((entry) => entry.id === id);

const linkPeer = SqlClient.SqlClient.pipe(
  Effect.flatMap(
    (sql) => sql`
      INSERT INTO peer_environment_links
        (environment_id, secret_name, label, urls_json, access, linked_at, expires_at)
      VALUES ('peer', 'secret', 'VPS', '[]', 'full', '2026-12-01', '2027-12-01')
    `,
  ),
);

const baseThread = (
  threadId: ThreadId,
  projectId: ProjectId,
  lineage: OrchestrationV2DomainEvent["payload"] extends infer P
    ? P extends { lineage?: infer L }
      ? L
      : never
    : never = {
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: threadId,
  },
  worktreePath: string | null = null,
  toolOverrides?: ThreadToolOverrides,
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`thread-created:${threadId}`),
  type: "thread.created",
  threadId,
  providerInstanceId,
  occurredAt: at,
  payload: {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId,
    title: threadId,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath,
    activeProviderThreadId: null,
    lineage,
    forkedFrom: null,
    ...(toolOverrides === undefined ? {} : { toolOverrides }),
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  },
});

const applyEvents = (events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    yield* Effect.forEach(events, (event) => store.apply(event), { discard: true });
  });

const seedRunWithProvider = (input: {
  readonly suffix: string;
  readonly driver: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId;
}) =>
  Effect.gen(function* () {
    const threadId = ThreadId.make(`thread:${input.suffix}`);
    const projectId = ProjectId.make(`project:${input.suffix}`);
    const runId = RunId.make(`run:${input.suffix}`);
    const providerThreadId = ProviderThreadId.make(`provider-thread:${input.suffix}`);
    const attemptId = RunAttemptId.make(`attempt:${input.suffix}`);
    const providerTurnId = ProviderTurnId.make(`provider-turn:${input.suffix}`);
    const rootNodeId = NodeId.make(`node:${input.suffix}`);
    const messageId = MessageId.make(`message:${input.suffix}`);
    const run = {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId: input.instanceId,
      modelSelection: { instanceId: input.instanceId, model: "gpt-5" },
      providerThreadId,
      userMessageId: messageId,
      rootNodeId,
      activeAttemptId: attemptId,
      status: "completed" as const,
      requestedAt: at,
      startedAt: at,
      completedAt: at,
      checkpointId: null,
      contextHandoffId: null,
    };
    yield* applyEvents([
      baseThread(threadId, projectId),
      {
        id: EventId.make(`provider-thread:${input.suffix}`),
        type: "provider-thread.updated",
        threadId,
        occurredAt: at,
        payload: {
          id: providerThreadId,
          driver: input.driver,
          providerInstanceId: input.instanceId,
          providerSessionId: ProviderSessionId.make(`session:${input.suffix}`),
          appThreadId: threadId,
          ownerNodeId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: 1,
          lastRunOrdinal: 1,
          handoffIds: [],
          forkedFrom: null,
          createdAt: at,
          updatedAt: at,
        },
      },
      {
        id: EventId.make(`run:${input.suffix}`),
        type: "run.created",
        threadId,
        runId,
        nodeId: rootNodeId,
        driver: input.driver,
        providerInstanceId: input.instanceId,
        occurredAt: at,
        payload: { ...run, status: "running", completedAt: null },
      },
      {
        id: EventId.make(`attempt:${input.suffix}`),
        type: "run-attempt.created",
        threadId,
        runId,
        nodeId: rootNodeId,
        driver: input.driver,
        providerInstanceId: input.instanceId,
        occurredAt: at,
        payload: {
          id: attemptId,
          runId,
          attemptOrdinal: 1,
          rootNodeId,
          providerInstanceId: input.instanceId,
          providerThreadId,
          providerTurnId,
          reason: "initial",
          status: "completed",
          startedAt: at,
          completedAt: at,
        },
      },
      {
        id: EventId.make(`run-complete:${input.suffix}`),
        type: "run.updated",
        threadId,
        runId,
        nodeId: rootNodeId,
        driver: input.driver,
        providerInstanceId: input.instanceId,
        occurredAt: at,
        payload: run,
      },
    ]);
  });

it.effect("marks what history already holds as retroactive and later finds as new", () =>
  Effect.gen(function* () {
    const service = yield* AchievementService.AchievementService;
    yield* Ref.set(buckets, [bucket("2026-11-30", 2e8)]);
    yield* Ref.set(usageSources, []);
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

const historyAchievementSeeds: ReadonlyArray<{
  readonly id: AchievementId;
  readonly seed: Effect.Effect<
    unknown,
    SqlError | ProjectionStore.ProjectionStoreV2Error,
    SqlClient.SqlClient | ProjectionStore.ProjectionStoreV2
  >;
}> = [
  {
    id: "mobile_paired",
    seed: SqlClient.SqlClient.pipe(
      Effect.flatMap(
        (sql) =>
          sql`INSERT INTO auth_sessions
          (session_id, subject, scopes, method, client_device_type, issued_at, expires_at)
          VALUES ('mobile-session', 'phone', '[]', 'pairing', 'mobile', '2026-12-01', '2027-12-01')`,
      ),
    ),
  },
  {
    id: "remote_delegate",
    seed: Effect.gen(function* () {
      const threadId = ThreadId.make("thread:remote-delegate");
      const runId = RunId.make("run:remote-delegate");
      const taskId = NodeId.make("task:remote-delegate");
      yield* applyEvents([
        baseThread(threadId, ProjectId.make("project:remote-delegate")),
        {
          id: EventId.make("subagent:remote-delegate"),
          type: "subagent.updated",
          threadId,
          runId,
          nodeId: taskId,
          occurredAt: at,
          payload: {
            id: taskId,
            threadId,
            runId,
            parentNodeId: NodeId.make("node:remote-delegate"),
            origin: "app_owned",
            createdBy: "agent",
            driver: driverCodex,
            providerInstanceId,
            providerThreadId: null,
            childThreadId: null,
            remoteChild: {
              environmentId: EnvironmentId.make("environment:remote"),
              threadId: ThreadId.make("thread:remote-child"),
              label: "VPS",
            },
            nativeTaskRef: null,
            prompt: "Work remotely",
            title: null,
            model: null,
            completionWake: "always",
            completionDelivery: { state: "pending", observedByRunId: null },
            status: "completed",
            result: "done",
            startedAt: at,
            completedAt: at,
            updatedAt: at,
          },
        },
      ]);
    }),
  },
  {
    id: "guest_share",
    seed: Effect.gen(function* () {
      const threadId = ThreadId.make("thread:guest-share");
      const projectId = ProjectId.make("project:guest-share");
      const thread = baseThread(threadId, projectId);
      if (thread.type !== "thread.created") return;
      yield* applyEvents([
        thread,
        {
          id: EventId.make("guest-share:updated"),
          type: "thread.guest-share-updated",
          threadId,
          occurredAt: at,
          payload: {
            ...thread.payload,
            guestShare: {
              id: GuestShareId.make("guest-share:1"),
              host: "env.t3.test",
              createdAt: DateTime.formatIso(at),
              expiresAt: DateTime.formatIso(DateTime.makeUnsafe(Date.UTC(2026, 12, 2))),
              guestName: "Sam",
              messages: [],
            },
          },
        },
      ]);
    }),
  },
  {
    id: "cross_harness_delegate",
    seed: Effect.gen(function* () {
      const threadId = ThreadId.make("thread:cross-harness");
      const projectId = ProjectId.make("project:cross-harness");
      const runId = RunId.make("run:cross-harness");
      const providerThreadId = ProviderThreadId.make("provider-thread:cross-harness");
      const rootNodeId = NodeId.make("node:cross-harness");
      const taskId = NodeId.make("task:cross-harness");
      yield* applyEvents([
        baseThread(threadId, projectId),
        {
          id: EventId.make("provider-thread:cross-harness"),
          type: "provider-thread.updated",
          threadId,
          occurredAt: at,
          payload: {
            id: providerThreadId,
            driver: driverCodex,
            providerInstanceId,
            providerSessionId: ProviderSessionId.make("session:cross-harness"),
            appThreadId: threadId,
            ownerNodeId: null,
            nativeThreadRef: null,
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: 1,
            lastRunOrdinal: 1,
            handoffIds: [],
            forkedFrom: null,
            createdAt: at,
            updatedAt: at,
          },
        },
        {
          id: EventId.make("run:cross-harness"),
          type: "run.created",
          threadId,
          runId,
          nodeId: rootNodeId,
          driver: driverCodex,
          providerInstanceId,
          occurredAt: at,
          payload: {
            id: runId,
            threadId,
            ordinal: 1,
            providerInstanceId,
            modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
            providerThreadId,
            userMessageId: MessageId.make("message:cross-harness"),
            rootNodeId,
            activeAttemptId: null,
            status: "running",
            requestedAt: at,
            startedAt: at,
            completedAt: null,
            checkpointId: null,
            contextHandoffId: null,
          },
        },
        {
          id: EventId.make("subagent:cross-harness"),
          type: "subagent.updated",
          threadId,
          runId,
          nodeId: taskId,
          occurredAt: at,
          payload: {
            id: taskId,
            threadId,
            runId,
            parentNodeId: rootNodeId,
            origin: "app_owned",
            createdBy: "agent",
            driver: driverClaude,
            providerInstanceId: claudeInstanceId,
            providerThreadId,
            childThreadId: ThreadId.make("thread:cross-harness-child"),
            nativeTaskRef: null,
            prompt: "Hand off to Claude",
            title: null,
            model: null,
            completionWake: "always",
            completionDelivery: { state: "pending", observedByRunId: null },
            status: "completed",
            result: "done",
            startedAt: at,
            completedAt: at,
            updatedAt: at,
          },
        },
      ]);
    }),
  },
  {
    id: "provider_handoff",
    seed: Effect.gen(function* () {
      const sourceThreadId = ThreadId.make("thread:handoff-source");
      const targetThreadId = ThreadId.make("thread:handoff-target");
      yield* applyEvents([
        baseThread(sourceThreadId, ProjectId.make("project:handoff")),
        baseThread(targetThreadId, ProjectId.make("project:handoff")),
        {
          id: EventId.make("context-transfer:provider-handoff"),
          type: "context-transfer.created",
          threadId: targetThreadId,
          occurredAt: at,
          payload: {
            id: ContextTransferId.make("transfer:provider-handoff"),
            type: "provider_handoff",
            sourceThreadId,
            targetThreadId,
            sourcePoint: { threadId: sourceThreadId },
            basePoint: null,
            sourceProviderInstanceId: providerInstanceId,
            targetProviderInstanceId: claudeInstanceId,
            targetRunId: null,
            status: "consumed",
            resolution: null,
            createdBy: "user",
            error: null,
            createdAt: at,
            updatedAt: at,
            consumedAt: at,
          },
        },
      ]);
    }),
  },
  {
    id: "polyglot",
    seed: Effect.forEach(
      [
        { suffix: "polyglot-codex", driver: driverCodex, instanceId: providerInstanceId },
        { suffix: "polyglot-claude", driver: driverClaude, instanceId: claudeInstanceId },
        {
          suffix: "polyglot-cursor",
          driver: ProviderDriverKind.make("cursor"),
          instanceId: ProviderInstanceId.make("cursor"),
        },
      ] as const,
      (entry) => seedRunWithProvider(entry),
      { discard: true },
    ),
  },
  {
    id: "thread_fork",
    seed: Effect.gen(function* () {
      const parentId = ThreadId.make("thread:fork-parent");
      const childId = ThreadId.make("thread:fork-child");
      const projectId = ProjectId.make("project:fork");
      yield* applyEvents([
        baseThread(parentId, projectId),
        baseThread(childId, projectId, {
          parentThreadId: parentId,
          relationshipToParent: "fork",
          rootThreadId: parentId,
        }),
      ]);
    }),
  },
  {
    id: "scheduled_task_ran",
    seed: SqlClient.SqlClient.pipe(
      Effect.flatMap(
        (sql) =>
          sql`INSERT INTO scheduled_tasks ${sql.insert({
            task_id: "scheduled:achievement",
            title: "Nightly",
            prompt: "Run",
            enabled: 1,
            schedule_json: '{"type":"interval","everyMs":60000}',
            project_id: "project:scheduled",
            thread_id: null,
            workspace_strategy_json: '{"type":"root"}',
            model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
            runtime_mode: "full-access",
            interaction_mode: "default",
            created_by: "user",
            creation_source: "web",
            created_at: "2026-12-01T00:00:00.000Z",
            updated_at: "2026-12-01T00:00:00.000Z",
            next_run_at: null,
            last_run_at: "2026-12-01T00:00:00.000Z",
            last_run_status: "succeeded",
            last_run_error: null,
            run_count: 1,
          })}`,
      ),
    ),
  },
  {
    id: "plugged_in",
    seed: Ref.set(mcpStatuses, [
      { id: McpServerId.make("mcp-down"), status: "failed", error: "spawn failed" },
      { id: McpServerId.make("mcp-up"), status: "connected", tools: [] },
    ]),
  },
  {
    id: "diet_plan",
    seed: applyEvents([
      baseThread(ThreadId.make("thread:diet"), ProjectId.make("project:diet"), undefined, null, {
        mcpServers: { "mcp-up": true, "mcp-heavy": false },
      }),
    ]),
  },
  {
    id: "worktree_created",
    seed: applyEvents([
      baseThread(
        ThreadId.make("thread:worktree"),
        ProjectId.make("project:worktree"),
        undefined,
        "/tmp/worktrees/achievement",
      ),
    ]),
  },
  {
    id: "zero_human_edits_pr",
    seed: Effect.gen(function* () {
      const threadId = ThreadId.make("thread:zero-edits-pr");
      const projectId = ProjectId.make("project:zero-edits-pr");
      const created = baseThread(threadId, projectId, undefined, "/tmp/worktrees/zero-edits-pr");
      if (created.type !== "thread.created") return;
      const prLink: ThreadPullRequestLink = {
        host: "github.com",
        repository: "acme/app",
        number: 42,
        url: "https://github.com/acme/app/pull/42",
        source: "created",
        linkedAt: DateTime.formatIso(at),
        snapshot: {
          state: "merged",
          title: "Agent PR",
          headBranch: "agent-branch",
          baseBranch: "main",
          isDraft: false,
          updatedAt: null,
          syncedAt: DateTime.formatIso(at),
        },
        stack: null,
      };
      yield* applyEvents([
        created,
        {
          id: EventId.make("thread:zero-edits-pr:sync"),
          type: "thread.pull-request-synced",
          threadId,
          providerInstanceId,
          occurredAt: at,
          payload: { ...created.payload, pullRequests: [prLink] },
        },
      ]);
    }),
  },
];

it.effect.each(historyAchievementSeeds)(
  "unlocks $id from stored history after checkHistory",
  ({ id, seed }) =>
    Effect.gen(function* () {
      yield* Ref.set(buckets, []);
      yield* Ref.set(usageSources, []);
      yield* Ref.set(mcpStatuses, []);
      yield* seed;
      const service = yield* AchievementService.AchievementService;
      yield* service.checkHistory;
      const snapshot = yield* current;
      expect(hasUnlock(snapshot, id)).toBe(true);
      expect(snapshot.unlocks.find((entry) => entry.id === id)?.retroactive).toBe(true);
    }).pipe(Effect.ensuring(Ref.set(mcpStatuses, [])), Effect.provide(layerWithProjections)),
);

it.effect("unlocks cache_whisperer and touch_grass from usage history", () =>
  Effect.gen(function* () {
    yield* Ref.set(buckets, [bucket("2026-11-01", 0, 120), bucket("2026-11-10", 0, 0)]);
    yield* Ref.set(usageSources, [
      {
        fingerprint: {
          hostId: "host",
          provider: "claude",
          resolvedHomePath: "/home/.claude",
          volumeId: "volume",
        },
        status: "ok",
        scannedFiles: 1,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 1,
        message: null,
      },
    ]);
    const service = yield* AchievementService.AchievementService;
    yield* service.checkUsage;
    const snapshot = yield* current;
    expect(hasUnlock(snapshot, "cache_whisperer")).toBe(true);
    expect(hasUnlock(snapshot, "touch_grass")).toBe(true);
  }).pipe(Effect.provide(layer)),
);

it.effect("does not unlock near-miss history achievements", () =>
  Effect.gen(function* () {
    const parentId = ThreadId.make("thread:near-miss-parent");
    const projectId = ProjectId.make("project:near-miss");
    const runId = RunId.make("run:near-miss");
    const providerThreadId = ProviderThreadId.make("provider-thread:near-miss");
    const rootNodeId = NodeId.make("node:near-miss");
    const taskId = NodeId.make("task:near-miss");
    const worktreeThreadId = ThreadId.make("thread:near-miss-worktree");
    const worktreeCreated = baseThread(
      worktreeThreadId,
      projectId,
      undefined,
      "/tmp/worktrees/near-miss",
    );
    const prLink: ThreadPullRequestLink = {
      host: "github.com",
      repository: "acme/app",
      number: 99,
      url: "https://github.com/acme/app/pull/99",
      source: "manual",
      linkedAt: DateTime.formatIso(at),
      snapshot: {
        state: "merged",
        title: "Human-linked PR",
        headBranch: "feature",
        baseBranch: "main",
        isDraft: false,
        updatedAt: null,
        syncedAt: DateTime.formatIso(at),
      },
      stack: null,
    };
    if (worktreeCreated.type !== "thread.created") return;
    yield* applyEvents([
      baseThread(parentId, projectId),
      baseThread(ThreadId.make("thread:near-miss-side-chat"), projectId, {
        parentThreadId: parentId,
        relationshipToParent: "fork",
        rootThreadId: parentId,
        sideChat: true,
      }),
      {
        id: EventId.make("provider-thread:near-miss"),
        type: "provider-thread.updated",
        threadId: parentId,
        occurredAt: at,
        payload: {
          id: providerThreadId,
          driver: driverCodex,
          providerInstanceId,
          providerSessionId: ProviderSessionId.make("session:near-miss"),
          appThreadId: parentId,
          ownerNodeId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: 1,
          lastRunOrdinal: 1,
          handoffIds: [],
          forkedFrom: null,
          createdAt: at,
          updatedAt: at,
        },
      },
      {
        id: EventId.make("run:near-miss"),
        type: "run.created",
        threadId: parentId,
        runId,
        nodeId: rootNodeId,
        driver: driverCodex,
        providerInstanceId,
        occurredAt: at,
        payload: {
          id: runId,
          threadId: parentId,
          ordinal: 1,
          providerInstanceId,
          modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
          providerThreadId,
          userMessageId: MessageId.make("message:near-miss"),
          rootNodeId,
          activeAttemptId: null,
          status: "running",
          requestedAt: at,
          startedAt: at,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
      {
        id: EventId.make("subagent:near-miss-same-harness"),
        type: "subagent.updated",
        threadId: parentId,
        runId,
        nodeId: taskId,
        occurredAt: at,
        payload: {
          id: taskId,
          threadId: parentId,
          runId,
          parentNodeId: rootNodeId,
          origin: "app_owned",
          createdBy: "agent",
          driver: driverCodex,
          providerInstanceId,
          providerThreadId,
          childThreadId: ThreadId.make("thread:near-miss-child"),
          nativeTaskRef: null,
          prompt: "Same harness",
          title: null,
          model: null,
          completionWake: "always",
          completionDelivery: { state: "pending", observedByRunId: null },
          status: "completed",
          result: "done",
          startedAt: at,
          completedAt: at,
          updatedAt: at,
        },
      },
      worktreeCreated,
      {
        id: EventId.make("thread:near-miss-worktree:sync"),
        type: "thread.pull-request-synced",
        threadId: worktreeThreadId,
        providerInstanceId,
        occurredAt: at,
        payload: { ...worktreeCreated.payload, pullRequests: [prLink] },
      },
    ]);
    const service = yield* AchievementService.AchievementService;
    yield* service.checkHistory;
    const snapshot = yield* current;
    expect(hasUnlock(snapshot, "thread_fork")).toBe(false);
    expect(hasUnlock(snapshot, "cross_harness_delegate")).toBe(false);
    expect(hasUnlock(snapshot, "zero_human_edits_pr")).toBe(false);
  }).pipe(Effect.provide(layerWithProjections)),
);

const seedSpareContextRun = (input: {
  readonly suffix: string;
  readonly toolCount: number;
  readonly compaction: boolean;
  readonly fill: number | null;
}) =>
  Effect.gen(function* () {
    const threadId = ThreadId.make(`thread:${input.suffix}`);
    const projectId = ProjectId.make(`project:${input.suffix}`);
    const runId = RunId.make(`run:${input.suffix}`);
    const providerThreadId = ProviderThreadId.make(`provider-thread:${input.suffix}`);
    const attemptId = RunAttemptId.make(`attempt:${input.suffix}`);
    const providerTurnId = ProviderTurnId.make(`provider-turn:${input.suffix}`);
    const rootNodeId = NodeId.make(`node:${input.suffix}`);
    const tools = Array.from({ length: input.toolCount }, (_, index) => ({
      id: EventId.make(`tool:${input.suffix}:${index}`),
      type: "turn-item.updated" as const,
      threadId,
      runId,
      nodeId: rootNodeId,
      driver: driverCodex,
      providerInstanceId,
      occurredAt: at,
      payload: {
        id: TurnItemId.make(`item:${input.suffix}:${index}`),
        threadId,
        runId,
        nodeId: rootNodeId,
        providerThreadId,
        providerTurnId,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: index + 1,
        status: "completed" as const,
        title: "command",
        startedAt: at,
        completedAt: at,
        updatedAt: at,
        type: "command_execution" as const,
        input: "true",
      },
    }));
    yield* applyEvents([
      baseThread(threadId, projectId),
      {
        id: EventId.make(`provider-thread:${input.suffix}`),
        type: "provider-thread.updated",
        threadId,
        occurredAt: at,
        payload: {
          id: providerThreadId,
          driver: driverCodex,
          providerInstanceId,
          providerSessionId: ProviderSessionId.make(`session:${input.suffix}`),
          appThreadId: threadId,
          ownerNodeId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: 1,
          lastRunOrdinal: 1,
          handoffIds: [],
          forkedFrom: null,
          createdAt: at,
          updatedAt: at,
        },
      },
      {
        id: EventId.make(`run:${input.suffix}`),
        type: "run.created",
        threadId,
        runId,
        nodeId: rootNodeId,
        driver: driverCodex,
        providerInstanceId,
        occurredAt: at,
        payload: {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId,
          modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
          providerThreadId,
          userMessageId: MessageId.make(`message:${input.suffix}`),
          rootNodeId,
          activeAttemptId: attemptId,
          status: "completed",
          requestedAt: at,
          startedAt: at,
          completedAt: at,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
      {
        id: EventId.make(`attempt:${input.suffix}`),
        type: "run-attempt.created",
        threadId,
        runId,
        nodeId: rootNodeId,
        driver: driverCodex,
        providerInstanceId,
        occurredAt: at,
        payload: {
          id: attemptId,
          runId,
          attemptOrdinal: 1,
          rootNodeId,
          providerInstanceId,
          providerThreadId,
          providerTurnId,
          reason: "initial",
          status: "completed",
          startedAt: at,
          completedAt: at,
        },
      },
      {
        id: EventId.make(`provider-turn:${input.suffix}`),
        type: "provider-turn.updated",
        threadId,
        nodeId: rootNodeId,
        driver: driverCodex,
        occurredAt: at,
        payload: {
          id: providerTurnId,
          providerThreadId,
          nodeId: rootNodeId,
          runAttemptId: attemptId,
          nativeTurnRef: null,
          ordinal: 1,
          status: "completed",
          startedAt: at,
          completedAt: at,
          ...(input.fill === null
            ? {}
            : {
                tokenUsage: {
                  usedTokens: Math.round(input.fill * 1_000_000),
                  maxTokens: 1_000_000,
                  updatedAt: DateTime.formatIso(at),
                },
              }),
        },
      },
      ...tools,
      ...(input.compaction
        ? [
            {
              id: EventId.make(`compaction:${input.suffix}`),
              type: "turn-item.updated" as const,
              threadId,
              runId,
              nodeId: rootNodeId,
              driver: driverCodex,
              providerInstanceId,
              occurredAt: at,
              payload: {
                id: TurnItemId.make(`item:${input.suffix}:compaction`),
                threadId,
                runId,
                nodeId: rootNodeId,
                providerThreadId,
                providerTurnId,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: input.toolCount + 1,
                status: "completed" as const,
                title: "compaction",
                startedAt: at,
                completedAt: at,
                updatedAt: at,
                type: "compaction" as const,
                driver: driverCodex,
              },
            },
          ]
        : []),
    ]);
    return { threadId, runId };
  });

it.effect("unlocks context_to_spare after a low-fill tool-heavy completed run", () =>
  Effect.gen(function* () {
    const { threadId, runId } = yield* seedSpareContextRun({
      suffix: "context-spare",
      toolCount: 5,
      compaction: true,
      fill: 0.1,
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE orchestration_v2_projection_turn_items SET run_id = 'previous-run'
      WHERE thread_id = ${threadId} AND type = 'compaction'`;
    const service = yield* AchievementService.AchievementService;
    yield* service.checkRun({ threadId, runId });
    expect(hasUnlock(yield* current, "context_to_spare")).toBe(true);
  }).pipe(Effect.provide(layerWithProjections)),
);

it.effect("remembers a completed scheduled run after its task row is gone", () =>
  Effect.gen(function* () {
    const { threadId, runId } = yield* seedSpareContextRun({
      suffix: "scheduled-history",
      toolCount: 0,
      compaction: false,
      fill: null,
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO orchestration_v2_projection_messages
      (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json, search_text)
      VALUES ('message:scheduled-history', ${threadId}, ${runId}, 'user', 0,
        '2026-12-01', '2026-12-01', '{"scheduledTaskId":"removed-task"}', '')`;
    const service = yield* AchievementService.AchievementService;
    yield* service.checkHistory;
    expect(hasUnlock(yield* current, "scheduled_task_ran")).toBe(true);
  }).pipe(Effect.provide(layerWithProjections)),
);

it.effect.each([
  { name: "compaction", suffix: "context-spare-compaction", compaction: true, fill: 0.1 },
  { name: "high fill", suffix: "context-spare-full", compaction: false, fill: 0.9 },
  {
    name: "too few tools",
    suffix: "context-spare-tools",
    compaction: false,
    fill: 0.1,
    toolCount: 4,
  },
] as const)(
  "does not unlock context_to_spare for $name",
  ({ suffix, compaction, fill, toolCount = 5 }) =>
    Effect.gen(function* () {
      const { threadId, runId } = yield* seedSpareContextRun({
        suffix,
        toolCount,
        compaction,
        fill,
      });
      const service = yield* AchievementService.AchievementService;
      yield* service.checkRun({ threadId, runId });
      expect(hasUnlock(yield* current, "context_to_spare")).toBe(false);
    }).pipe(Effect.provide(layerWithProjections)),
);
