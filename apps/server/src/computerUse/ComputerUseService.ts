/**
 * Computer use on the Mac this environment runs on: which thread may drive it, and every agent
 * action, checked here before it reaches the desktop app's executor.
 */
import {
  type ComputerUseRun,
  type ComputerUseLabel,
  type ComputerUseScan,
  ComputerUseVisible,
  type ComputerUseAction,
  type ComputerUseCaptureGeometry,
  type ComputerUseContext,
  type ComputerUseDisplay,
  ComputerUseCaptureGeometry as CaptureGeometrySchema,
  ComputerUseContext as ContextSchema,
  ComputerUseDisplay as DisplaySchema,
  ComputerUseError,
  type ComputerUsePermission,
  ComputerUseStatus,
  ComputerUseVoice,
  ComputerUseTiming,
  COMPUTER_USE_UNSUPPORTED_STATUS,
  type EnvironmentId,
  type ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ComputerUseExecutor from "./ComputerUseExecutor.ts";

/** The agent calling a tool: its thread and the provider instance running it. */
export interface ComputerUseCaller {
  readonly providerSessionId: string;
  readonly threadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
}

export interface ComputerUseScreenshot extends ComputerUseVoice {
  readonly reaction?: number;
  readonly timing?: ComputerUseTiming;
  readonly geometry: ComputerUseCaptureGeometry;
  readonly png: string;
  readonly unchanged?: boolean;
  readonly displays: ReadonlyArray<ComputerUseDisplay>;
  readonly context: ComputerUseContext;
}

export const MAX_WAIT_SECONDS = 10;

export class ComputerUseService extends Context.Service<
  ComputerUseService,
  {
    /** Whether the desktop gave this server its executor; fixed for the server's life. */
    readonly available: boolean;
    /** Asks the desktop again, so a permission granted in System Settings shows up. */
    readonly status: Effect.Effect<ComputerUseStatus>;
    readonly statusChanges: Stream.Stream<ComputerUseStatus>;
    readonly setEnabled: (enabled: boolean) => Effect.Effect<ComputerUseStatus, ComputerUseError>;
    readonly openPermissionSettings: (
      permission: ComputerUsePermission,
    ) => Effect.Effect<void, ComputerUseError>;
    /** Starts the executor session for this thread; only one thread on the Mac holds it. */
    readonly allowThread: (
      threadId: ThreadId,
    ) => Effect.Effect<ComputerUseStatus, ComputerUseError>;
    /** The user's Stop: ends whichever session runs, at once, from any client. */
    readonly stop: Effect.Effect<ComputerUseStatus, ComputerUseError>;
    readonly verifyVision: (
      caller: ComputerUseCaller,
      code?: string,
    ) => Effect.Effect<string | undefined, ComputerUseError>;
    readonly screenshot: (
      caller: ComputerUseCaller,
      input: {
        readonly displayId?: number | undefined;
        readonly waitForChange?: boolean | undefined;
        readonly live?: boolean | undefined;
        readonly compact?: boolean | undefined;
        readonly sinceCaptureId?: string | undefined;
      },
    ) => Effect.Effect<ComputerUseScreenshot, ComputerUseError>;
    readonly visible: (
      caller: ComputerUseCaller,
      captureId: string,
      scan: ComputerUseScan,
    ) => Effect.Effect<ComputerUseVisible, ComputerUseError>;
    readonly run: (
      caller: ComputerUseCaller,
      run: ComputerUseRun & { readonly press?: ComputerUseLabel },
    ) => Effect.Effect<ComputerUseScreenshot, ComputerUseError>;
    readonly act: (
      caller: ComputerUseCaller,
      action: ComputerUseAction,
    ) => Effect.Effect<void, ComputerUseError>;
    readonly wait: (
      caller: ComputerUseCaller,
      seconds: number,
    ) => Effect.Effect<void, ComputerUseError>;
    /** Pause capture while retaining the user’s thread grant. */
    readonly release: (caller: ComputerUseCaller) => Effect.Effect<void, ComputerUseError>;
  }
>()("t3/computerUse/ComputerUseService") {}

interface Grant {
  vision?: { instance: ProviderInstanceId; session: string; pending?: string };
  readonly threadId: ThreadId;
  readonly sessionToken: string;
}

const decodeChallenge = Schema.decodeUnknownEffect(
  Schema.Struct({ code: Schema.String.check(Schema.isPattern(/^[0-9]{5}$/)), png: Schema.String }),
);
const matches = (held: Grant, caller: ComputerUseCaller) =>
  held.vision?.instance === caller.providerInstanceId &&
  held.vision.session === caller.providerSessionId;
const needsVision = () =>
  new ComputerUseError({
    code: "provider-unsupported",
    message:
      "Call computer_screenshot first. Read the verification image and repeat computer_screenshot with visionCode. If you cannot see it, stop and tell the user this session needs MCP image support.",
  });
const decodeStatus = Schema.decodeUnknownEffect(ComputerUseStatus);
const decodeVisible = Schema.decodeUnknownEffect(ComputerUseVisible);
const decodePoint = Schema.decodeUnknownOption(Schema.Tuple([Schema.Int, Schema.Int]));
const decodeGeometry = Schema.decodeUnknownEffect(CaptureGeometrySchema);
const decodeDisplays = Schema.decodeUnknownEffect(Schema.Array(DisplaySchema));
const decodeContext = Schema.decodeUnknownEffect(ContextSchema);
const decodeSessionToken = Schema.decodeUnknownEffect(
  Schema.Struct({ sessionToken: Schema.String }),
);
const decodePng = Schema.decodeUnknownEffect(
  Schema.Struct({
    ...ComputerUseVoice.fields,
    timing: Schema.optionalKey(ComputerUseTiming),
    data: Schema.String,
    unchanged: Schema.optional(Schema.Boolean),
  }),
);

const malformed = () =>
  new ComputerUseError({ code: "failed", message: "Gustaf's executor sent an unexpected reply." });

/** Run statuses that mean the user stopped the thread's work. */
const STOPPED_RUN: ReadonlySet<string> = new Set(["interrupted", "cancelled"]);

/** Executor errors that mean the session is gone, so the thread's permission is too. */
const SESSION_ENDED: ReadonlySet<string> = new Set([
  "no-session",
  "cancelled",
  "permission-required",
]);

export const make = Effect.gen(function* () {
  const executor = yield* ComputerUseExecutor.ComputerUseExecutor;
  const environmentId: EnvironmentId = yield* (yield* ServerEnvironment.ServerEnvironment)
    .getEnvironmentId;
  const engine = yield* Orchestrator.OrchestratorV2;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const statusRef = yield* SubscriptionRef.make<ComputerUseStatus>(COMPUTER_USE_UNSUPPORTED_STATUS);
  // Grant changes run one at a time, so a stop for one thread never ends another's new session.
  const grants = yield* Semaphore.make(1);
  let grant: Grant | undefined;

  const publish = (status: ComputerUseStatus) => SubscriptionRef.set(statusRef, status);
  const dropGrant = (held: Grant) =>
    Effect.sync(() => {
      if (grant === held) grant = undefined;
    });

  const status = executor.available
    ? executor.request({ op: "status" }).pipe(
        Effect.flatMap((value) => decodeStatus(value).pipe(Effect.mapError(malformed))),
        Effect.tap(publish),
        Effect.catch((error) =>
          Effect.logWarning("computer use status unavailable", { code: error.code }).pipe(
            Effect.andThen(SubscriptionRef.get(statusRef)),
          ),
        ),
      )
    : Effect.succeed(COMPUTER_USE_UNSUPPORTED_STATUS);

  const owns = (value: ComputerUseStatus, held: Grant) =>
    value.owner?.environmentId === environmentId && value.owner.threadId === held.threadId;

  /** The desktop ended the session on its own: the menu bar, the emergency shortcut, a permission. */
  const reconcile = (event: ComputerUseExecutor.ComputerUseExecutorEvent) =>
    grants.withPermits(1)(
      Effect.gen(function* () {
        if (event._tag === "Disconnected") {
          const held = grant;
          grant = undefined;
          return yield* publish({
            ...COMPUTER_USE_UNSUPPORTED_STATUS,
            ...(held === undefined ? {} : { lastEndReason: "connection-lost" as const }),
          });
        }
        const held = grant;
        if (held === undefined || owns(event.status, held)) return yield* publish(event.status);
        // A pushed status can be older than a session started after it; ask once more.
        const fresh = yield* status;
        if (!owns(fresh, held)) yield* dropGrant(held);
      }),
    );

  const ended = (error: ComputerUseError, held: Grant) =>
    SESSION_ENDED.has(error.code)
      ? grants
          .withPermits(1)(dropGrant(held))
          .pipe(Effect.andThen(status), Effect.andThen(Effect.fail(error)))
      : Effect.fail(error);

  const requireGrant = Effect.fn("ComputerUseService.requireGrant")(function* (
    caller: ComputerUseCaller,
  ) {
    if (!executor.available) return yield* ComputerUseExecutor.unavailableError();
    const instance = yield* providers.getInstance(caller.providerInstanceId);
    if (instance === undefined) {
      return yield* new ComputerUseError({
        code: "provider-unsupported",
        message: "The provider instance is no longer available.",
      });
    }
    // Behind any stop in progress: once Stop starts, no later action reaches the Mac.
    const held = yield* grants.withPermits(1)(Effect.sync(() => grant));
    if (held === undefined || held.threadId !== caller.threadId) {
      return yield* new ComputerUseError({
        code: "not-allowed",
        message:
          "The user has not allowed computer use in this thread, or stopped it. Ask them to turn on Control Mac for this thread, then try again. Do not try to reach the screen another way.",
      });
    }
    return held;
  });

  const inSession = <A>(
    caller: ComputerUseCaller,
    run: (held: Grant) => Effect.Effect<A, ComputerUseError>,
  ) =>
    requireGrant(caller).pipe(
      Effect.flatMap((held) => run(held).pipe(Effect.catch((error) => ended(error, held)))),
    );

  /** Ends the session if `threadId` holds it, such as when the thread stops or is archived. */
  const endThread = Effect.fn("ComputerUseService.endThread")(function* (threadId: ThreadId) {
    yield* grants.withPermits(1)(
      Effect.gen(function* () {
        const held = grant;
        if (held?.threadId !== threadId) return;
        // Tokenless, so the desktop cuts a step in flight short instead of queueing behind it.
        yield* executor
          .request({ op: "stop" })
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("computer use stop failed", { code: error.code }),
            ),
          );
        yield* dropGrant(held);
      }),
    );
    yield* status;
  });

  if (executor.available) {
    yield* Stream.fromSubscription(yield* executor.subscribe).pipe(
      Stream.runForEach(reconcile),
      forkParked,
    );
    yield* engine.streamDomainEvents.pipe(
      Stream.filter(
        (event) =>
          grant?.threadId === event.threadId &&
          (event.type === "thread.archived" ||
            event.type === "thread.deleted" ||
            (event.type === "run.updated" && STOPPED_RUN.has(event.payload.status))),
      ),
      Stream.runForEach((event) => endThread(event.threadId)),
      Effect.catch((error) =>
        Effect.logWarning("computer use stopped following threads", { error: error._tag }),
      ),
      forkParked,
    );
    yield* status.pipe(forkParked);
  }

  const observe = Effect.fn("ComputerUseService.observe")(function* (
    held: Grant,
    shot: unknown,
    frame: ComputerUseVoice & {
      timing?: ComputerUseTiming;
      data: string;
      unchanged?: boolean | undefined;
    },
  ) {
    const geometry = yield* decodeGeometry(shot).pipe(Effect.mapError(malformed));
    const { data, unchanged, ...voice } = frame;
    const displays = yield* executor
      .request({ op: "displays", sessionToken: held.sessionToken })
      .pipe(Effect.flatMap((value) => decodeDisplays(value).pipe(Effect.mapError(malformed))));
    const context = yield* executor
      .request({ op: "context", sessionToken: held.sessionToken })
      .pipe(Effect.flatMap((value) => decodeContext(value).pipe(Effect.mapError(malformed))));
    return {
      geometry,
      png: data,
      ...voice,
      displays,
      context,
      ...(unchanged ? { unchanged: true } : {}),
    };
  });
  return ComputerUseService.of({
    visible: Effect.fn("ComputerUseService.visible")(function* (caller, captureId, scan) {
      return yield* inSession(caller, (held) =>
        Effect.gen(function* () {
          if (!matches(held, caller) || held.vision?.pending !== undefined)
            return yield* needsVision();
          const reply = yield* executor.request({
            op: "sense",
            sessionToken: held.sessionToken,
            captureId,
            regions: [scan],
            reset: false,
          });
          if (reply === -1) return { visible: [] };
          if (reply === -2)
            return yield* new ComputerUseError({
              code: "invalid-action",
              message: "More than one matching control. No input sent.",
            });
          const result = yield* decodeVisible(reply).pipe(Effect.mapError(malformed));
          if (result.visible.some((index) => !("labels" in scan) || index >= scan.labels.length))
            return yield* malformed();
          return result;
        }),
      );
    }),
    run: Effect.fn("ComputerUseService.run")(function* (caller, run) {
      return yield* inSession(caller, (held) =>
        Effect.gen(function* () {
          if (!matches(held, caller) || held.vision?.pending !== undefined)
            return yield* needsVision();
          let batch = run;
          let reaction: number | undefined;
          if (run.react || run.press) {
            const regions = run.react?.regions ?? [];
            const timeoutMs = run.react?.timeoutMs ?? 4000;
            if (
              (run.steps.length > 0 &&
                (regions.length !== run.steps.length ||
                  regions.some((r) => r.match === "changed"))) ||
              run.steps.some((step) => step.type !== "click" && step.type !== "ellipse")
            )
              return yield* new ComputerUseError({
                code: "invalid-action",
                message: "Supply one click or ellipse per watch region.",
              });
            const deadline = (yield* Clock.currentTimeNanos) + BigInt(timeoutMs) * 1000000n;
            let reset = true;
            while (true) {
              const found = yield* executor.request({
                op: "sense",
                reset,
                sessionToken: held.sessionToken,
                captureId: run.captureId,
                regions: run.press ? [run.press] : regions,
              });
              reset = false;
              if ((yield* Clock.currentTimeNanos) >= deadline)
                return yield* new ComputerUseError({
                  code: "failed",
                  message: "Watch timed out. No input sent.",
                });
              if (run.press && found !== -1) {
                const [l, t, r, b] = run.press.bounds;
                const point = decodePoint(found);
                if (point._tag === "None")
                  return yield* new ComputerUseError({
                    code: "invalid-action",
                    message: "No unique label. No input sent.",
                  });
                const [x, y] = point.value;
                if (x < l || x >= r || y < t || y >= b) return yield* malformed();
                batch = { captureId: run.captureId, steps: [{ type: "click", x, y }] };
                break;
              }
              if (found !== -1) {
                if (
                  typeof found !== "number" ||
                  !Number.isInteger(found) ||
                  found < 0 ||
                  found >= regions.length
                )
                  return yield* new ComputerUseError({
                    code: "invalid-action",
                    message: "Ambiguous watch result. No input sent.",
                  });
                const step = run.steps[found];

                reaction = found;
                batch = { captureId: run.captureId, steps: step ? [step] : [] };
                break;
              }
              yield* Effect.sleep(Duration.millis(40));
            }
          }
          const shot = yield* executor.request({
            op: "run",
            sessionToken: held.sessionToken,
            run: batch,
          });
          const frame = yield* decodePng(shot).pipe(Effect.mapError(malformed));
          const result = yield* observe(held, shot, frame);
          return reaction === undefined ? result : { ...result, reaction };
        }),
      );
    }),
    available: executor.available,
    status,
    // A new viewer asks the desktop first: permissions change in System Settings without an event.
    statusChanges: Stream.unwrap(Effect.as(status, SubscriptionRef.changes(statusRef))),
    setEnabled: Effect.fn("ComputerUseService.setEnabled")(function* (enabled) {
      const value = yield* executor.request({ op: "set-enabled", enabled });
      if (!enabled) yield* grants.withPermits(1)(Effect.sync(() => (grant = undefined)));
      const next = yield* decodeStatus(value).pipe(Effect.mapError(malformed));
      yield* publish(next);
      return next;
    }),
    openPermissionSettings: Effect.fn("ComputerUseService.openPermissionSettings")(
      function* (permission) {
        yield* executor.request({ op: "open-permission-settings", permission });
      },
    ),
    allowThread: Effect.fn("ComputerUseService.allowThread")(function* (threadId) {
      yield* Effect.annotateCurrentSpan({ "thread.id": threadId });
      if (!executor.available) return yield* ComputerUseExecutor.unavailableError();
      const titles = yield* engine
        .getThreadTitles([threadId])
        .pipe(
          Effect.mapError(
            () => new ComputerUseError({ code: "failed", message: "Could not read the thread." }),
          ),
        );
      const title = titles[threadId];
      if (title === undefined) {
        return yield* new ComputerUseError({ code: "invalid-request", message: "No such thread." });
      }
      yield* grants.withPermits(1)(
        Effect.gen(function* () {
          const value = yield* executor.request({
            op: "start",
            owner: { environmentId, threadId, label: title.trim() || "Gustaf" },
          });
          const { sessionToken } = yield* decodeSessionToken(value).pipe(
            Effect.mapError(malformed),
          );
          grant = { threadId, sessionToken };
        }),
      );
      return yield* status;
    }),
    stop: grants
      .withPermits(1)(
        executor
          .request({ op: "stop" })
          .pipe(Effect.tap(() => Effect.sync(() => (grant = undefined)))),
      )
      .pipe(Effect.andThen(status), Effect.withSpan("ComputerUseService.stop")),
    verifyVision: Effect.fn("ComputerUseService.verifyVision")(function* (caller, code) {
      return yield* inSession(caller, (held) =>
        Effect.gen(function* () {
          if (matches(held, caller) && held.vision?.pending === undefined) return undefined;
          if (code !== undefined) {
            if (!matches(held, caller) || code !== held.vision?.pending) {
              if (matches(held, caller)) delete held.vision;
              return yield* needsVision();
            }
            held.vision = {
              instance: caller.providerInstanceId,
              session: caller.providerSessionId,
            };
            return undefined;
          }
          const result = yield* executor.request({ op: "vision", sessionToken: held.sessionToken });
          const challenge = yield* decodeChallenge(result).pipe(Effect.mapError(malformed));
          held.vision = {
            instance: caller.providerInstanceId,
            session: caller.providerSessionId,
            pending: challenge.code,
          };
          return challenge.png;
        }),
      );
    }),
    screenshot: Effect.fn("ComputerUseService.screenshot")(function* (caller, input) {
      return yield* inSession(caller, (held) =>
        Effect.gen(function* () {
          if (!matches(held, caller) || held.vision?.pending !== undefined)
            return yield* needsVision();
          const capture = executor.request({
            op: "screenshot",
            sessionToken: held.sessionToken,
            ...(input.live ? { live: true } : {}),
            ...(input.compact ? { maxWidth: 768, maxHeight: 768 } : {}),
            ...(input.sinceCaptureId === undefined ? {} : { sinceCaptureId: input.sinceCaptureId }),
            ...(input.displayId === undefined ? {} : { displayId: input.displayId }),
          });
          let shot = yield* capture;
          let frame = yield* decodePng(shot).pipe(Effect.mapError(malformed));
          if (input.waitForChange && input.sinceCaptureId) {
            for (const delay of [100, 200, 400]) {
              if (!frame.unchanged || frame.transcript) break;
              yield* Effect.sleep(Duration.millis(delay));
              shot = yield* capture;
              frame = yield* decodePng(shot).pipe(Effect.mapError(malformed));
            }
          }
          return yield* observe(held, shot, frame);
        }),
      );
    }),
    act: Effect.fn("ComputerUseService.act")(function* (caller, action) {
      yield* Effect.annotateCurrentSpan({ "computerUse.action": action.type });
      yield* inSession(caller, (held) =>
        matches(held, caller) && held.vision?.pending === undefined
          ? executor.request({ op: "act", sessionToken: held.sessionToken, action })
          : Effect.fail(needsVision()),
      );
    }),
    wait: Effect.fn("ComputerUseService.wait")(function* (caller, seconds) {
      yield* requireGrant(caller);
      yield* Effect.sleep(Duration.seconds(Math.min(Math.max(seconds, 0), MAX_WAIT_SECONDS)));
      // Stopped meanwhile: say so now rather than on the next action.
      yield* requireGrant(caller);
    }),
    release: Effect.fn("ComputerUseService.release")(function* (caller) {
      yield* inSession(caller, (held) =>
        executor.request({ op: "pause", sessionToken: held.sessionToken }),
      );
      yield* status;
    }),
  });
});

export const layer = Layer.effect(ComputerUseService, make).pipe(
  Layer.provide(ComputerUseExecutor.layer),
);
