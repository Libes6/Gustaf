import { type ComputerUseAction, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import {
  followLive,
  followObjective,
  followGoal,
  pilotSocket,
} from "../../../computerUse/LocalPilot.ts";
import * as ComputerUseService from "../../../computerUse/ComputerUseService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  ComputerScreenshotToolkit,
  ComputerStandardToolkit,
  type ComputerUseToolkit,
} from "./tools.ts";

const caller = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) =>
    scope.thread === undefined
      ? Effect.fail(
          new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Only an agent in a Gustaf thread can control the Mac.",
          }),
        )
      : Effect.succeed({
          providerSessionId: scope.thread.providerSessionId,
          threadId: scope.thread.threadId,
          providerInstanceId: scope.thread.providerInstanceId,
        }),
  ),
);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** Positive line deltas scroll up and left, as a CGEvent scroll wheel does. */
const SCROLL = {
  up: [0, 1],
  down: [0, -1],
  left: [1, 0],
  right: [-1, 0],
} as const;

const act = Effect.fn("ComputerUseToolkit.act")(function* (action: ComputerUseAction) {
  const service = yield* ComputerUseService.ComputerUseService;
  yield* service.act(yield* caller, action);
  return { done: true };
});

function frame(shot: ComputerUseService.ComputerUseScreenshot) {
  return {
    ...(pilotSocket() ? { localPilot: true } : {}),
    ...(shot.timing ? { timing: shot.timing } : {}),
    ...(shot.reaction === undefined ? {} : { reaction: shot.reaction }),
    captureId: shot.geometry.captureId,
    displayId: shot.geometry.displayId,
    displays: shot.displays.map(({ id, name, main }) => ({ id, name, main })),
    screen: shot.context.screen,
    ...(shot.voiceState === undefined ? {} : { voiceState: shot.voiceState }),
    ...(shot.transcript === undefined ? {} : { transcript: shot.transcript }),
    ...(shot.context.app === undefined ? {} : { app: shot.context.app.name }),
    ...(shot.context.windowTitle === undefined ? {} : { windowTitle: shot.context.windowTitle }),
    ...(shot.unchanged
      ? { unchanged: true }
      : {
          screenshot: {
            mimeType: "image/png" as const,
            data: shot.png,
            width: shot.geometry.width,
            height: shot.geometry.height,
          },
        }),
  };
}
const handlers = {
  computer_run: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      const agent = yield* caller;
      const { liveTask, objective, goal, ...batch } = input;
      if (liveTask) {
        const socket = pilotSocket();
        if (!socket || objective || goal || batch.react || batch.steps.length)
          return yield* invalid("Use liveTask alone with empty steps and local pilot enabled.");
        const initial = yield* service.run(agent, batch);
        const { shot, ...pilot } = yield* followLive(
          socket,
          liveTask,
          initial,
          (run) => service.run(agent, run),
          (id, scan) => service.visible(agent, id, scan),
        );
        return { ...frame(shot), pilot };
      }
      if (objective && (goal || batch.steps.length || batch.react))
        return yield* invalid("Use objective alone with empty steps.");
      if (goal && batch.react) return yield* invalid("Choose react or goal.");
      const socket = pilotSocket();
      if (!objective && !goal && !batch.react && !batch.steps.length)
        return yield* invalid("Provide steps or a local goal.");
      if (goal?.some((target) => target.action !== "press") && !socket)
        return yield* invalid("Local pilot unavailable. No actions ran.");
      const shot = yield* service.run(agent, batch);
      if (objective) {
        const {
          shot: last,
          status,
          actions,
        } = yield* followObjective(
          socket,
          objective,
          shot,
          (run) => service.run(agent, run),
          (id, scan) => service.visible(agent, id, scan),
        );
        return { ...frame(last), pilot: { status, actions } };
      }
      if (!goal) return frame(shot);
      const {
        shot: last,
        status,
        actions,
      } = yield* followGoal(socket ?? "", goal, shot, (run) => service.run(agent, run));
      return { ...frame(last), pilot: { status, actions } };
    }),
  ),
  computer_screenshot: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      const agent = yield* caller;
      const challenge = yield* service.verifyVision(agent, input?.visionCode);
      if (challenge !== undefined)
        return {
          verification:
            "Read the five digits in this test image. Call computer_screenshot again with visionCode and the same options. If no image is visible, stop. Never ask the user for this code.",
          screenshot: { mimeType: "image/png" as const, data: challenge, width: 320, height: 100 },
        };
      const shot = yield* service.screenshot(agent, input ?? {});
      return frame(shot);
    }),
  ),
  computer_mouse: McpToolAccess.actsAsCaller((input) =>
    Effect.suspend(() => {
      const at = { captureId: input.captureId, x: input.x, y: input.y };
      switch (input.action) {
        case "click":
          return act({ type: "click", at });
        case "double_click":
          return act({ type: "click", at, count: 2 });
        case "right_click":
          return act({ type: "click", at, button: "right" });
        case "move":
          return act({ type: "move", at });
        case "drag":
          return input.toX === undefined || input.toY === undefined
            ? Effect.fail(invalid("A drag needs toX and toY."))
            : act({
                type: "drag",
                from: at,
                to: { captureId: input.captureId, x: input.toX, y: input.toY },
              });
      }
    }),
  ),
  computer_scroll: McpToolAccess.actsAsCaller((input) => {
    const lines = input.lines ?? 5;
    const [x, y] = SCROLL[input.direction];
    return act({
      type: "scroll",
      at: { captureId: input.captureId, x: input.x, y: input.y },
      deltaX: x * lines,
      deltaY: y * lines,
    });
  }),
  computer_keyboard: McpToolAccess.actsAsCaller((input) =>
    input.text !== undefined && input.keys === undefined
      ? act({ type: "type", text: input.text })
      : input.keys !== undefined && input.text === undefined
        ? act({ type: "key", keys: input.keys, ...(input.repeat ? { repeat: input.repeat } : {}) })
        : Effect.fail(invalid("Pass exactly one of text or keys.")),
  ),
  computer_background: McpToolAccess.actsAsCaller((input) => act({ ...input, type: "background" })),
  computer_open_app: McpToolAccess.actsAsCaller((input) =>
    act({ type: "activate", app: input.app }),
  ),
  computer_wait: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      yield* service.wait(yield* caller, input.seconds);
      return { done: true };
    }),
  ),
  computer_stop: McpToolAccess.actsAsCaller(() =>
    Effect.gen(function* () {
      const service = yield* ComputerUseService.ComputerUseService;
      yield* service.release(yield* caller);
      return { done: true };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof ComputerUseToolkit.tools>;

const { computer_screenshot, computer_run, ...standardHandlers } = handlers;

export const layerStandard = McpToolAccess.toLayer(ComputerStandardToolkit, standardHandlers);

export const layerScreenshot = McpToolAccess.toLayer(ComputerScreenshotToolkit, {
  computer_screenshot,
  computer_run,
});
