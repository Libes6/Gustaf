// @effect-diagnostics nodeBuiltinImport:off -- Exercise the actual HTTP transport on an isolated Unix socket.
import * as NodeHttp from "node:http";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ComputerUseError } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ComputerUseScreenshot } from "./ComputerUseService.ts";
import { followLive, followGoal, followObjective } from "./LocalPilot.ts";

const frame = (id: string): ComputerUseScreenshot => ({
  geometry: {
    captureId: id,
    displayId: 1,
    width: 501,
    height: 501,
    bounds: { x: 0, y: 0, width: 501, height: 501 },
    scale: 1,
  },
  context: {
    app: { name: "Preview", pid: 3, bundleId: "com.apple.Preview" },
    screen: "available",
    windowTitle: "Board",
  },
  displays: [],
  png: id,
});
const task = {
  action: "ellipse" as const,
  task: "Draw one oval",
  bounds: [10, 10, 490, 490] as const,
};
it.live("limits local visual actions by type, bounds, repeated decision and window", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(() =>
      NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "pilot-")),
    );
    const socket = NodePath.join(dir, "p.sock");
    let content = '{"action":"ellipse","box":[100,100,300,300]}';
    const server = NodeHttp.createServer((req, res) => {
      req.resume();
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    try {
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(socket, resolve);
          }),
      );
      const calls: unknown[] = [];
      const run = (other = false) =>
        followGoal(socket, [task, task], frame("one"), (batch) => {
          calls.push(batch);
          const next = frame("two");
          return Effect.succeed(
            other ? { ...next, context: { ...next.context, windowTitle: "other" } } : next,
          );
        });
      expect(yield* run()).toMatchObject({ actions: 1, status: "repeat" });
      expect(calls).toEqual([
        { captureId: "one", steps: [{ type: "ellipse", x: 50, y: 50, toX: 150, toY: 150 }] },
      ]);
      expect(yield* run(true)).toMatchObject({ actions: 1, status: "screen changed" });
      content = '{"action":"ellipse","box":[0,0,300,300]}';
      expect(yield* run()).toMatchObject({ actions: 0, status: "outside bounds" });
      content = '{"action":"click","point":[100,100]}';
      expect(yield* run()).toMatchObject({ actions: 0, status: "unexpected action" });
      content = '{"action":"key","keys":["cmd","q"]}';
      expect(yield* run()).toMatchObject({
        actions: 0,
        status: "model unavailable or invalid reply",
      });
      expect(calls).toHaveLength(2);
      content = '{"action":"click","point":[250,750]}';
      for (const stale of [true, false]) {
        let scans = 0;
        const live = yield* followLive(
          socket,
          {
            task: "Open settings",
            bounds: [50, 100, 251, 301],
            maxActions: 1,
            action: "click",
            timeoutMs: 2000,
          },
          frame("first"),
          (batch) => {
            expect(batch.steps).toEqual([{ type: "click", x: 100, y: 250 }]);
            expect(scans).toBe(stale ? 4 : 2);
            return Effect.succeed(frame("next"));
          },
          (_, scan) => {
            scans++;
            return Effect.succeed({
              visible: [],
              digest: stale && scans > 1 ? "new" : "old",
              ...("visual" in scan && !scan.verify ? { png: "test" } : {}),
            });
          },
        );
        expect(live.metrics.discarded).toBe(stale ? 1 : 0);
        expect(live.actions).toBe(1);
      }
      content = '{"choice":0}';
      for (const changed of ["buttons", "window", "title"]) {
        let scans = 0;
        const result = yield* followObjective(
          socket,
          { ...objective, allowed: "discover" },
          frame("initial"),
          (batch) => {
            if (batch.press) {
              expect(changed).toBe("title");
              expect(batch.press).toEqual({
                label: "Network",
                bounds: task.bounds,
                requireButton: true,
              });
            }
            return Effect.succeed({
              ...frame("final"),
              context: { ...frame("final").context, windowTitle: "Details" },
            });
          },
          (id, scan) => {
            expect("discover" in scan && scan.discover).toBe(true);
            return Effect.succeed(
              id === "initial"
                ? {
                    visible: [],
                    window: changed === "window" && scans++ > 0 ? "b" : "a",
                    buttons: [changed === "buttons" && scans++ > 0 ? "different" : "Network"],
                  }
                : { visible: [0], window: "a" },
            );
          },
        );
        expect(result.actions).toBe(changed === "title" ? 1 : 0);
        expect(result.status).toBe(
          changed === "window"
            ? "window changed"
            : changed === "buttons"
              ? "screen changed during decision"
              : "confirmed",
        );
      }
    } finally {
      server.close();
      yield* Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true }));
    }
  }),
);

it.effect("waits for the new view and resolves the next control locally without a model", () =>
  Effect.gen(function* () {
    const watch = {
      regions: [{ match: "changed", bounds: [50, 50, 200, 200] }],
      timeoutMs: 1000,
    } as const;
    const calls: unknown[] = [];
    const result = yield* followGoal(
      "",
      [
        { ...task, action: "press", task: "Continue" },
        { ...task, action: "press", task: "Готово", watch },
      ],
      frame("before"),
      (batch) => {
        calls.push(batch);
        return Effect.succeed(frame(String(calls.length)));
      },
    );
    expect(result).toMatchObject({ actions: 2, status: "plan exhausted" });
    expect(calls).toEqual([
      { captureId: "before", steps: [], press: { label: "Continue", bounds: task.bounds } },
      { captureId: "1", steps: [], react: watch },
      { captureId: "2", steps: [], press: { label: "Готово", bounds: task.bounds } },
    ]);
  }),
);

const objective = {
  task: "Open details",
  allowed: ["Details", "Continue"],
  until: "Summary",
  bounds: task.bounds,
};
it.effect(
  "follows visible controls in screen order and verifies the result without pressing it",
  () =>
    Effect.gen(function* () {
      const inputs: string[] = [];
      const result = yield* followObjective(
        undefined,
        objective,
        frame("a"),
        (batch) => {
          if (batch.press) inputs.push(batch.press.label);
          return Effect.succeed(frame(String(inputs.length)));
        },
        (id) => Effect.succeed({ visible: id === "a" ? [2] : id === "1" ? [2, 1] : [0, 1] }),
      );
      expect(inputs).toEqual(["Continue", "Details"]);
      expect(result.status).toBe("confirmed");
    }),
);
it.effect("avoids ambiguous input and rejects a transient completion", () =>
  Effect.gen(function* () {
    for (const seen of [[1, 2], [0]]) {
      const result = yield* followObjective(
        undefined,
        objective,
        frame("a"),
        (batch) => {
          expect(batch.press).toBeUndefined();
          return Effect.succeed(frame("b"));
        },
        (id) => Effect.succeed({ visible: id === "a" ? seen : [] }),
      );
      expect(result.status).toBe(
        seen.length === 2 ? "multiple choices require local pilot" : "unconfirmed",
      );
    }
  }),
);

it.effect("runs repeated native labels on the same panel without image inference", () =>
  Effect.gen(function* () {
    const labels = ["Open", "Next", "Next", "Back", "Next", "Next", "Back", "Next", "Finish"];
    const sent: string[] = [];
    const result = yield* followLive(
      "",
      {
        task: "Walk through pages",
        action: "click",
        bounds: task.bounds,
        press: labels,
        maxActions: labels.length,
        timeoutMs: 40000,
      },
      frame("first"),
      (batch) => {
        expect(batch.press?.requireButton).toBe(true);
        sent.push(batch.press?.label ?? "");
        return Effect.succeed(frame(String(sent.length)));
      },
      () => Effect.die("unexpected visual request"),
    );
    expect(sent).toEqual(labels);
    expect(result.status).toBe("sequence completed");
    expect(result.metrics.decisions).toBe(0);
  }),
);

it.effect(
  "keeps completed button metrics on a missing label and scopes operation names to Calculator",
  () =>
    Effect.gen(function* () {
      for (const bundleId of ["com.apple.calculator", "com.apple.Preview"]) {
        const shot = frame("start");
        const initial = {
          ...shot,
          context: { ...shot.context, app: { name: "App", pid: 3, bundleId } },
        };
        const sent: string[] = [];
        const result = yield* followLive(
          "",
          {
            task: "Use the panel",
            action: "click",
            bounds: task.bounds,
            press: ["1", "2", "5", "плюс", "3"],
            maxActions: 5,
            timeoutMs: 3000,
          },
          initial,
          (batch) => {
            sent.push(batch.press?.label ?? "");
            if (sent.length === 4)
              return Effect.fail(
                new ComputerUseError({
                  code: "invalid-action",
                  message: "No unique label. No input sent.",
                }),
              );
            return Effect.succeed({
              ...initial,
              geometry: { ...initial.geometry, captureId: String(sent.length) },
            });
          },
          () => Effect.die("unexpected scan"),
        );
        expect(sent).toEqual([
          "1",
          "2",
          "5",
          bundleId === "com.apple.calculator" ? "Прибавить" : "плюс",
        ]);
        expect(result.actions).toBe(3);
        expect(result.status).toContain("step 4");
        expect(result.shot.geometry.captureId).toBe("3");
        expect(result.metrics.decisions).toBe(0);
      }
    }),
);

it.effect(
  "verifies the destination after the last permitted click, even across a title change",
  () =>
    Effect.gen(function* () {
      const result = yield* followLive(
        "",
        {
          task: "Open details",
          action: "click",
          press: ["Details"],
          until: "Summary",
          bounds: task.bounds,
          maxActions: 1,
          timeoutMs: 2000,
        },
        frame("first"),
        (batch) =>
          Effect.succeed({
            ...frame(batch.press ? "changed" : "confirmed"),
            context: { ...frame("a").context, windowTitle: "Summary" },
          }),
        (id) => Effect.succeed({ window: "w", visible: id === "first" ? [] : [0] }),
      );
      expect(result.status).toBe("confirmed");
      expect(result.actions).toBe(1);
      expect(result.metrics.observations).toBe(3);
      expect(result.shot.geometry.captureId).toBe("confirmed");
    }),
);

it.effect("never sends another click if the native window was replaced", () =>
  Effect.gen(function* () {
    const sent: string[] = [];
    const result = yield* followLive(
      "",
      {
        task: "Navigate",
        action: "click",
        press: ["Details", "Summary"],
        until: "Ready",
        bounds: task.bounds,
        maxActions: 2,
        timeoutMs: 2000,
      },
      frame("first"),
      (batch) => {
        sent.push(batch.press?.label ?? "");
        return Effect.succeed(frame("next"));
      },
      (id) => Effect.succeed({ window: id, visible: [] }),
    );
    expect(sent).toEqual(["Details"]);
    expect(result.status).toBe("window changed");
  }),
);
