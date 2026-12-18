/**
 * Computer use: agents seeing and driving a whole Mac through the desktop app's executor.
 * The desktop app speaks this as NDJSON over the file-descriptor pair it gives its primary
 * backend (`desktopComputerUseFd` / `desktopComputerUseControlFd` in desktopBootstrap.ts); the
 * server service, RPC and MCP reuse it.
 */
import * as Schema from "effect/Schema";

import { NonNegativeInt, PositiveInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ComputerUseRect = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type ComputerUseRect = typeof ComputerUseRect.Type;

export const ComputerUseDisplay = Schema.Struct({
  id: NonNegativeInt,
  name: Schema.String,
  main: Schema.Boolean,
  /** Global display points: origin at the main display's top left, y down, negative allowed. */
  bounds: ComputerUseRect,
  /** Pixels per point, 2 on Retina. */
  scale: Schema.Finite,
});
export type ComputerUseDisplay = typeof ComputerUseDisplay.Type;

export const ComputerUsePermissions = Schema.Struct({
  screenRecording: Schema.Boolean,
  accessibility: Schema.Boolean,
});
export type ComputerUsePermissions = typeof ComputerUsePermissions.Type;

export const ComputerUsePermission = Schema.Literals(["screen-recording", "accessibility"]);
export type ComputerUsePermission = typeof ComputerUsePermission.Type;

export const ComputerUseOwner = Schema.Struct({
  environmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  threadId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  /** Shown in the Mac's menu-bar indicator, such as the thread title. The executor cuts it to 80. */
  label: Schema.String,
});
export type ComputerUseOwner = typeof ComputerUseOwner.Type;

export const ComputerUseAvailability = Schema.Literals([
  /** Not macOS, or an environment without the desktop app's executor. */
  "unsupported",
  "disabled",
  "permissions-required",
  "ready",
  "active",
]);
export type ComputerUseAvailability = typeof ComputerUseAvailability.Type;

export const ComputerUseEndReason = Schema.Literals([
  "stopped-by-user",
  "emergency-shortcut",
  "stopped-by-owner",
  "connection-lost",
  "permission-revoked",
  "disabled",
  "app-quit",
]);
export type ComputerUseEndReason = typeof ComputerUseEndReason.Type;

export const ComputerUseStatus = Schema.Struct({
  availability: ComputerUseAvailability,
  /**
   * Present only while the feature is on; the executor does not probe macOS before that. Absent
   * while on means the check itself failed, not that permissions are missing.
   */
  permissions: Schema.optional(ComputerUsePermissions),
  owner: Schema.optional(ComputerUseOwner),
  lastEndReason: Schema.optional(ComputerUseEndReason),
  emergencyShortcut: Schema.String,
});
export type ComputerUseStatus = typeof ComputerUseStatus.Type;

export const ComputerUseScreenState = Schema.Literals([
  "available",
  "locked",
  /** A secure field, such as a password prompt, has the keyboard: typing is refused. */
  "secure-input",
  /** A system dialog macOS does not let synthetic events reach. */
  "system-dialog",
]);
export type ComputerUseScreenState = typeof ComputerUseScreenState.Type;

export const ComputerUseFrontApp = Schema.Struct({
  name: Schema.String,
  bundleId: Schema.String,
  pid: Schema.Int,
});
export type ComputerUseFrontApp = typeof ComputerUseFrontApp.Type;

export const ComputerUseContext = Schema.Struct({
  screen: ComputerUseScreenState,
  app: Schema.optional(ComputerUseFrontApp),
  windowTitle: Schema.optional(Schema.String),
});
export type ComputerUseContext = typeof ComputerUseContext.Type;

/** What a screenshot's pixels are tied to. Actions address pixels of a capture by its id. */
export const ComputerUseCaptureGeometry = Schema.Struct({
  captureId: TrimmedNonEmptyString,
  displayId: NonNegativeInt,
  bounds: ComputerUseRect,
  scale: Schema.Finite,
  width: PositiveInt,
  height: PositiveInt,
});
export type ComputerUseCaptureGeometry = typeof ComputerUseCaptureGeometry.Type;

/** As the executor sends it: the PNG inline, base64. Never log `data`. */
export const ComputerUseTiming = Schema.Struct({
  frameToMatchMs: Schema.Finite,
  matchToInputMs: Schema.optionalKey(Schema.Finite),
});
export type ComputerUseTiming = typeof ComputerUseTiming.Type;
export const ComputerUseVoice = Schema.Struct({
  voiceState: Schema.optionalKey(Schema.String),
  transcript: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4000))),
});
export type ComputerUseVoice = typeof ComputerUseVoice.Type;

export const ComputerUseExecutorScreenshot = Schema.Struct({
  ...ComputerUseVoice.fields,
  timing: Schema.optionalKey(ComputerUseTiming),
  ...ComputerUseCaptureGeometry.fields,
  unchanged: Schema.optional(Schema.Boolean),
  mimeType: Schema.Literal("image/png"),
  data: Schema.String,
});
export type ComputerUseExecutorScreenshot = typeof ComputerUseExecutorScreenshot.Type;

export const ComputerUseImagePoint = Schema.Struct({
  captureId: TrimmedNonEmptyString,
  x: Schema.Finite,
  y: Schema.Finite,
});
export type ComputerUseImagePoint = typeof ComputerUseImagePoint.Type;

export const ComputerUseButton = Schema.Literals(["left", "right", "middle"]);
export type ComputerUseButton = typeof ComputerUseButton.Type;

/** The executor checks bounds again; these limits only fail early. */
export const ComputerUseBackground = Schema.Struct({
  bundle: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(4000))),
});
export type ComputerUseBackground = typeof ComputerUseBackground.Type;

export const ComputerUseAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("background"), ...ComputerUseBackground.fields }),
  Schema.Struct({ type: Schema.Literal("move"), at: ComputerUseImagePoint }),
  Schema.Struct({
    type: Schema.Literal("click"),
    at: ComputerUseImagePoint,
    button: Schema.optional(ComputerUseButton),
    count: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
  }),
  Schema.Struct({
    type: Schema.Literal("ellipse"),
    from: ComputerUseImagePoint,
    to: ComputerUseImagePoint,
  }),
  Schema.Struct({
    type: Schema.Literal("drag"),
    from: ComputerUseImagePoint,
    to: ComputerUseImagePoint,
    button: Schema.optional(ComputerUseButton),
  }),
  Schema.Struct({
    type: Schema.Literal("scroll"),
    at: ComputerUseImagePoint,
    deltaX: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))),
    deltaY: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))),
  }),
  Schema.Struct({
    type: Schema.Literal("type"),
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_000)),
  }),
  Schema.Struct({
    type: Schema.Literal("key"),
    /** Modifiers plus one key, such as ["command", "s"]. Letters name keys of the ANSI layout. */
    keys: Schema.Array(TrimmedNonEmptyString).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
    repeat: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
  }),
  Schema.Struct({
    type: Schema.Literal("activate"),
    /** An app name such as TextEdit, or a bundle id such as com.apple.TextEdit. */
    app: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  }),
]);
export type ComputerUseAction = typeof ComputerUseAction.Type;

export const ComputerUseErrorCode = Schema.Literals([
  "unauthorized",
  "invalid-request",
  "unsupported",
  "disabled",
  "declined",
  "permission-required",
  "busy",
  "no-session",
  "cancelled",
  "screen-locked",
  "secure-input",
  "system-dialog",
  "stale-capture",
  "out-of-bounds",
  "invalid-action",
  "emergency-stop-unavailable",
  "failed",
  /** Server only: the user has not allowed computer use in the calling thread. */
  "not-allowed",
  /** Server only: the calling provider does not show tool images to its model. */
  "provider-unsupported",
]);
export type ComputerUseErrorCode = typeof ComputerUseErrorCode.Type;

export class ComputerUseError extends Schema.TaggedError<ComputerUseError>()("ComputerUseError", {
  code: ComputerUseErrorCode,
  /** English, written for the agent; never carries captured pixels or typed text. */
  message: Schema.String,
}) {}

/** Requests the server sends. Each line also carries `id`. */
const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });
export const ComputerUseRegions = Schema.Array(
  Schema.Struct({
    bounds: Schema.Tuple([NonNegativeInt, NonNegativeInt, NonNegativeInt, NonNegativeInt]),
    match: Schema.Literals(["cross", "dark", "light", "changed"]),
  }),
).check(Schema.isMinLength(1), Schema.isMaxLength(12));
export type ComputerUseRegions = typeof ComputerUseRegions.Type;
export const ComputerUseLabel = Schema.Struct({
  requireButton: Schema.optional(Schema.Boolean),
  bounds: Schema.Tuple([NonNegativeInt, NonNegativeInt, NonNegativeInt, NonNegativeInt]),
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
});
export type ComputerUseLabel = typeof ComputerUseLabel.Type;
export const ComputerUseScan = Schema.Union([
  Schema.Struct({
    visual: Schema.Literal(true),
    bounds: ComputerUseLabel.fields.bounds,
    previous: Schema.optional(Schema.String),
    verify: Schema.Boolean,
  }),
  Schema.Struct({
    discover: Schema.optional(Schema.Boolean),
    bounds: ComputerUseLabel.fields.bounds,
    labels: Schema.Array(ComputerUseLabel.fields.label).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(12),
    ),
  }),
]);
export type ComputerUseScan = typeof ComputerUseScan.Type;
export const ComputerUseVisible = Schema.Struct({
  digest: Schema.optional(Schema.String),
  png: Schema.optional(Schema.String.check(Schema.isMaxLength(12000000))),
  buttons: Schema.optional(
    Schema.Array(ComputerUseLabel.fields.label).check(Schema.isMaxLength(64)),
  ),
  window: Schema.optional(Schema.String),
  visible: Schema.Array(NonNegativeInt).check(Schema.isMaxLength(12)),
});
export type ComputerUseVisible = typeof ComputerUseVisible.Type;
export const ComputerUseSenseRegions = Schema.Union([
  ComputerUseRegions,
  Schema.Tuple([ComputerUseLabel]),
  Schema.Tuple([ComputerUseScan]),
]);
export type ComputerUseSenseRegions = typeof ComputerUseSenseRegions.Type;
export const ComputerUseWatch = Schema.Struct({
  regions: ComputerUseRegions,
  timeoutMs: Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 20000 })),
});
export const ComputerUseRun = Schema.Struct({
  react: Schema.optional(ComputerUseWatch),
  captureId: TrimmedNonEmptyString,
  steps: Schema.Array(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal("click"), ...Point.fields }),
      Schema.Struct({
        type: Schema.Literal("ellipse"),
        ...Point.fields,
        toX: Schema.Finite,
        toY: Schema.Finite,
      }),
      Schema.Struct({
        type: Schema.Literal("drag"),
        ...Point.fields,
        toX: Schema.Finite,
        toY: Schema.Finite,
      }),
      Schema.Struct({
        type: Schema.Literal("key"),
        keys: Schema.Array(TrimmedNonEmptyString).check(
          Schema.isMinLength(1),
          Schema.isMaxLength(6),
        ),
      }),
      Schema.Struct({
        type: Schema.Literal("type"),
        text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
      }),
    ]),
  ).check(Schema.isMaxLength(12)),
});
export type ComputerUseRun = typeof ComputerUseRun.Type;
export const ComputerUseExecutorRequest = Schema.Union([
  Schema.Struct({ op: Schema.Literal("status") }),
  /** Turning on shows a native dialog on the Mac; only a person there can answer it. */
  Schema.Struct({ op: Schema.Literal("set-enabled"), enabled: Schema.Boolean }),
  Schema.Struct({
    op: Schema.Literal("open-permission-settings"),
    permission: ComputerUsePermission,
  }),
  Schema.Struct({ op: Schema.Literal("start"), owner: ComputerUseOwner }),
  /** Without a session token, stops whatever session runs: stopping is always allowed. */
  Schema.Struct({ op: Schema.Literal("stop"), sessionToken: Schema.optional(Schema.String) }),
  Schema.Struct({ op: Schema.Literal("pause"), sessionToken: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("sense"),
    reset: Schema.Boolean,
    sessionToken: Schema.String,
    captureId: TrimmedNonEmptyString,
    regions: ComputerUseSenseRegions,
  }),
  Schema.Struct({ op: Schema.Literal("run"), sessionToken: Schema.String, run: ComputerUseRun }),
  Schema.Struct({ op: Schema.Literal("vision"), sessionToken: Schema.String }),
  Schema.Struct({ op: Schema.Literal("displays"), sessionToken: Schema.String }),
  Schema.Struct({ op: Schema.Literal("context"), sessionToken: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("screenshot"),
    sessionToken: Schema.String,
    displayId: Schema.optional(NonNegativeInt),
    live: Schema.optional(Schema.Boolean),
    sinceCaptureId: Schema.optional(Schema.String),
    maxWidth: Schema.optional(PositiveInt),
    maxHeight: Schema.optional(PositiveInt),
  }),
  Schema.Struct({
    op: Schema.Literal("act"),
    sessionToken: Schema.String,
    action: ComputerUseAction,
  }),
]);
export type ComputerUseExecutorRequest = typeof ComputerUseExecutorRequest.Type;

export const ComputerUseExecutorReply = Schema.Union([
  Schema.Struct({ id: Schema.Number, ok: Schema.Literal(true), result: Schema.Unknown }),
  Schema.Struct({
    id: Schema.NullOr(Schema.Number),
    ok: Schema.Literal(false),
    error: Schema.Struct({ code: ComputerUseErrorCode, message: Schema.String }),
  }),
]);
export type ComputerUseExecutorReply = typeof ComputerUseExecutorReply.Type;

/** Sent unprompted, such as after Stop in the menu bar or the emergency shortcut. */
export const ComputerUseExecutorEvent = Schema.Struct({
  event: Schema.Literal("status"),
  status: ComputerUseStatus,
});
export type ComputerUseExecutorEvent = typeof ComputerUseExecutorEvent.Type;

/** An environment without the desktop app's executor, such as one on a VPS. */
export const COMPUTER_USE_UNSUPPORTED_STATUS: ComputerUseStatus = {
  availability: "unsupported",
  emergencyShortcut: "",
};

export const ComputerUseSetEnabledInput = Schema.Struct({ enabled: Schema.Boolean });
export const ComputerUseOpenPermissionSettingsInput = Schema.Struct({
  permission: ComputerUsePermission,
});
export const ComputerUseAllowThreadInput = Schema.Struct({ threadId: ThreadId });
