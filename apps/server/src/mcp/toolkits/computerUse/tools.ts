import {
  ComputerUseVoice,
  ComputerUseTiming,
  ComputerUseRun,
  ComputerUseBackground,
  ComputerUseError,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import {
  LiveTask,
  LiveMetrics,
  PilotGoal,
  PilotObjective,
} from "../../../computerUse/LocalPilot.ts";
import * as ComputerUseService from "../../../computerUse/ComputerUseService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ComputerUseService.ComputerUseService,
];

const ComputerToolFailure = Schema.Union([ComputerUseError, OrchestratorMcpFailure]);

const Pixel = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
const CaptureId = Schema.String.annotate({ description: "From computer_screenshot." });

const computerTool = <T extends Tool.Any>(tool: T, title: string, readonly: boolean): T =>
  tool
    .annotate(Tool.Title, title)
    .annotate(Tool.Readonly, readonly)
    .annotate(Tool.Destructive, !readonly)
    .annotate(Tool.Idempotent, readonly)
    .annotate(Tool.OpenWorld, true)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutComputerUse) as T;

const Frame = Schema.Struct({
  reaction: Schema.optional(Schema.Int),
  localPilot: Schema.optional(Schema.Boolean),
  pilot: Schema.optional(
    Schema.Struct({
      status: Schema.String,
      actions: Schema.Int,
      metrics: Schema.optional(LiveMetrics),
    }),
  ),
  captureId: Schema.String,
  displayId: Schema.Int,
  displays: Schema.Array(
    Schema.Struct({ id: Schema.Int, name: Schema.String, main: Schema.Boolean }),
  ),
  screen: Schema.String,
  app: Schema.optional(Schema.String),
  windowTitle: Schema.optional(Schema.String),
  ...ComputerUseVoice.fields,
  timing: Schema.optional(ComputerUseTiming),
  unchanged: Schema.optional(Schema.Boolean),
  screenshot: Schema.optional(
    Schema.Struct({
      mimeType: Schema.Literal("image/png"),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  ),
});
export const ComputerScreenshotTool = computerTool(
  Tool.make("computer_screenshot", {
    description:
      "See the user's Mac screen. For a timed visual response use computer_run with react before the change, not repeated screenshots. On the initial verification image, repeat this call with visionCode from the image before acting. Never ask the user to read it. Works only in a thread where the user turned on Control Mac; if refused, ask them to and stop. Other computer_* tools take pixels of this image with its `captureId`; take a new one after the screen changes. `displays` lists monitors for `displayId`.",
    parameters: Schema.Struct({
      visionCode: Schema.optional(
        Schema.String.annotate({
          description: "Five digits from the initial image capability check, only when requested.",
        }),
      ),
      live: Schema.optional(
        Schema.Boolean.annotate({
          description:
            "Use a local 15 fps screen stream for interactive tasks. Call again to read the latest frame and any on-device speech the user shared from the Mac menu. Partial transcripts can change. Never repeat an action for the same utterance.",
        }),
      ),
      waitForChange: Schema.optional(
        Schema.Boolean.annotate({
          description:
            "With sinceCaptureId, retry locally after 100, 200 and 400 ms while unchanged, instead of calling computer_wait.",
        }),
      ),
      compact: Schema.optional(
        Schema.Boolean.annotate({
          description:
            "Limit the long edge to 768 pixels for quick checks. Use the returned pixel coordinates.",
        }),
      ),
      sinceCaptureId: Schema.optional(
        Schema.String.annotate({
          description:
            "To check for changes, pass the last captureId with the same display and compact setting. If unchanged, reuse that image and captureId.",
        }),
      ),
      displayId: Schema.optional(
        Schema.Int.annotate({ description: "A monitor from `displays`. Default: main." }),
      ),
    }),
    success: Schema.Union([
      Schema.Struct({
        verification: Schema.String,
        screenshot: Schema.Struct({
          mimeType: Schema.Literal("image/png"),
          data: Schema.String,
          width: Schema.Int,
          height: Schema.Int,
        }),
      }),
      Frame,
    ]),
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Screenshot Mac",
  true,
);

const Done = Schema.Struct({ done: Schema.Boolean });

const ComputerMouseTool = computerTool(
  Tool.make("computer_mouse", {
    description:
      "Click, double-click, right-click, move to, or drag on the Mac at (x, y) of screenshot `captureId`. Drag ends at (toX, toY). Check the result with computer_screenshot.",
    parameters: Schema.Struct({
      action: Schema.Literals(["click", "double_click", "right_click", "move", "drag"]),
      captureId: CaptureId,
      x: Pixel,
      y: Pixel,
      toX: Schema.optional(Pixel),
      toY: Schema.optional(Pixel),
    }),
    success: Done,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Use Mac mouse",
  false,
);

const ComputerScrollTool = computerTool(
  Tool.make("computer_scroll", {
    description: "Scroll on the Mac at (x, y) of screenshot `captureId`.",
    parameters: Schema.Struct({
      captureId: CaptureId,
      x: Pixel,
      y: Pixel,
      direction: Schema.Literals(["up", "down", "left", "right"]),
      lines: Schema.optional(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })).annotate({
          description: "Default 5.",
        }),
      ),
    }),
    success: Done,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Scroll Mac",
  false,
);

const ComputerKeyboardTool = computerTool(
  Tool.make("computer_keyboard", {
    description:
      'Type `text` into the focused field on the Mac (any language), or press `keys` together, such as ["command", "s"] or ["return"]. Pass exactly one.',
    parameters: Schema.Struct({
      text: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_000))),
      keys: Schema.optional(
        Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
      ),
      repeat: Schema.optional(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
          description: "Presses of `keys`. Default 1.",
        }),
      ),
    }),
    success: Done,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Type on Mac",
  false,
);

const ComputerBackgroundTool = computerTool(
  Tool.make("computer_background", {
    description:
      "Press a uniquely labelled accessible button or link in a running Mac app by bundle ID and exact label. Supply text to replace a labelled non-secure text field instead. Does not move the pointer or activate the app. Verify the result.",
    parameters: ComputerUseBackground,
    success: Done,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Control background Mac app",
  false,
);

const ComputerOpenAppTool = computerTool(
  Tool.make("computer_open_app", {
    description: "Open or bring to front a Mac app by name or bundle id, such as TextEdit.",
    parameters: Schema.Struct({ app: Schema.String.check(Schema.isMinLength(1)) }),
    success: Done,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Open Mac app",
  false,
);

const ComputerWaitTool = computerTool(
  Tool.make("computer_wait", {
    description: `Wait up to ${ComputerUseService.MAX_WAIT_SECONDS} seconds for the Mac's screen to settle, such as while an app opens.`,
    parameters: Schema.Struct({
      seconds: Schema.Finite.check(
        Schema.isBetween({ minimum: 0, maximum: ComputerUseService.MAX_WAIT_SECONDS }),
      ),
    }),
    success: Done,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Wait",
  true,
);

const ComputerStopTool = computerTool(
  Tool.make("computer_stop", {
    description:
      "Pause Mac capture and microphone when finished. The thread remains allowed. Take a fresh screenshot before resuming.",
    // An empty struct serializes as `anyOf [object, array]`, which some providers reject.
    parameters: Schema.Struct({
      unfinished: Schema.optional(
        Schema.Boolean.annotate({ description: "True if you stop before the task is done." }),
      ),
    }),
    success: Done,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Stop controlling Mac",
  false,
);

export const ComputerRunTool = computerTool(
  Tool.make("computer_run", {
    description:
      'Batch 1-12 known actions using latest captureId pixels in one stable window. For ongoing visual work with localPilot use steps:[] plus liveTask alone. For native navigation prefer liveTask.until (unique final visible label) with click and no press: the local model chooses native buttons and checks the result. For fixed controls use liveTask.press: ordered exact native button labels in the UI language, repeats allowed, action click, resolved locally without vision. Include result display in the frame. Give one task, one action kind, numeric bounds [left,top,right,bottom] containing ONLY safe reversible targets, maxActions (1-24) and timeoutMs (1000-60000). Without until or press, local vision watches changes, chooses coordinates and acts until stopped. Verify final frame. Never use around sensitive or destructive controls. For variable workflows use steps:[] with objective: task, allowed reversible button labels (once each), until (unique final visible text), bounds [left,top,right,bottom]. With localPilot only, allowed:"discover" can navigate up to four unknown native buttons inside a safe region containing ONLY reversible navigation. Never use discovery around actions that modify data or settings. Multiple visible options require localPilot. Never authorize sensitive actions. For known sequences use steps:[] and goal (1-4 targets). Fastest: action press, task = exact visible button text, bounds = allowed [left,top,right,bottom]. Waits locally up to 4s and clicks one unique exact text match, no model needed. For visual click/drag/ellipse use localPilot:true capability and describe each goal task. Optional watch per target waits locally before deciding, e.g. changed for new content. For fixed responses use react instead of polling: monitor all regions simultaneously for 15-20s. One click or ellipse step per alternative, or steps:[] to only observe. changed is observation only. Match dark/light patches or dark X (cross: whole empty cell excluding grid lines). A visible match fires immediately. Ellipse uses freehand bounding box x,y,toX,toY. Never combine top-level react with goal. Only reversible tasks. Stop at sensitive actions or dialogs. Check final frame, earlier actions may have run on failure.',
    parameters: Schema.Struct({
      ...ComputerUseRun.fields,
      liveTask: Schema.optional(LiveTask),
      objective: Schema.optional(PilotObjective),
      goal: Schema.optional(PilotGoal),
    }),
    success: Frame,
    failure: ComputerToolFailure,
    dependencies,
  }),
  "Run Mac actions",
  false,
);
export const ComputerScreenshotToolkit = Toolkit.make(ComputerScreenshotTool, ComputerRunTool);

export const ComputerStandardToolkit = Toolkit.make(
  ComputerMouseTool,
  ComputerScrollTool,
  ComputerKeyboardTool,
  ComputerBackgroundTool,
  ComputerOpenAppTool,
  ComputerWaitTool,
  ComputerStopTool,
);

export const ComputerUseToolkit = Toolkit.make(
  ComputerScreenshotTool,
  ComputerRunTool,
  ComputerMouseTool,
  ComputerScrollTool,
  ComputerKeyboardTool,
  ComputerBackgroundTool,
  ComputerOpenAppTool,
  ComputerWaitTool,
  ComputerStopTool,
);
