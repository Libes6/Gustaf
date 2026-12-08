import { SourceControlProviderKind } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { SourceControlProviderError } from "@t3tools/contracts";
import { resolveThreadTitleLinks } from "./ThreadTitleLinks.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";

const layerRegistry = Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry);
const encodeSubject = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ title: Schema.String, body: Schema.String })),
);

it.effect(
  "uses provider-selected links, deduplicates anchors, and bounds lookups and summaries",
  () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const result = yield* resolveThreadTitleLinks({
        cwd: "/tmp/project",
        message:
          "https://docs.test/guide **https://forge.test/change/1**: [https://forge.test/change/1] https://forge.test/change/1#discussion https://forge.test/change/1?view=full `https://forge.test/change/2` https://forge.test/change/2. https://forge.test/change/3",
      }).pipe(
        Effect.provide(
          layerRegistry({
            resolveLink: ({ url, cwd }) =>
              Effect.succeed(
                url.host === "forge.test"
                  ? Effect.sync(() => {
                      expect(cwd).toBe("/tmp/project");
                      calls.push(url.href);
                      return { title: "t".repeat(400), body: "b".repeat(2_000) };
                    })
                  : undefined,
              ),
          }),
        ),
      );
      expect(calls).toEqual(["https://forge.test/change/1", "https://forge.test/change/2"]);
      expect(result).toBe(
        calls
          .map(
            (url) =>
              `${url}\n${encodeSubject({ title: "t".repeat(300), body: "b".repeat(1_200) })}`,
          )
          .join("\n\n"),
      );
    }),
);

it.effect("keeps lookup and driver failures out of generation and skips unlinked messages", () =>
  Effect.gen(function* () {
    expect(yield* resolveThreadTitleLinks({ cwd: "/tmp", message: "Fix pairing" })).toBeUndefined();
    expect(
      yield* resolveThreadTitleLinks({ cwd: "/tmp", message: "https://broken.test/change/1" }),
    ).toBeUndefined();
    const slow = yield* resolveThreadTitleLinks({
      cwd: "/tmp",
      message: "https://slow.test/change/1",
    }).pipe(Effect.forkChild);
    yield* TestClock.adjust("3 seconds");
    expect(yield* Fiber.join(slow)).toBeUndefined();
    expect(
      yield* resolveThreadTitleLinks({ cwd: "/tmp", message: "https://forge.test/change/1" }),
    ).toContain("unavailable");
  }).pipe(
    Effect.provide(
      layerRegistry({
        resolveLink: ({ url }) =>
          url.host === "broken.test"
            ? Effect.die(new Error("driver failed to load"))
            : url.host === "slow.test"
              ? Effect.never
              : Effect.succeed(
                  Effect.fail(
                    new SourceControlProviderError({
                      provider: SourceControlProviderKind.make("unknown"),
                      operation: "resolveLink",
                      cwd: "/tmp",
                      detail: "Unavailable",
                    }),
                  ),
                ),
      }),
    ),
  ),
);
