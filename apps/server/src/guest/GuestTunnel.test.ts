import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as RelayClient from "@t3tools/shared/relayClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as GuestTunnel from "./GuestTunnel.ts";

const relayClient = (resolved: "available" | "missing") =>
  Layer.succeed(
    RelayClient.RelayClient,
    RelayClient.RelayClient.of({
      resolve: Effect.succeed(
        resolved === "available"
          ? {
              status: "available",
              executablePath: "cloudflared",
              source: "path",
              version: RelayClient.CLOUDFLARED_VERSION,
            }
          : { status: "missing", version: RelayClient.CLOUDFLARED_VERSION },
      ),
      install: Effect.fail(
        new RelayClient.RelayClientInstallError({
          reason: "download_failed",
          message: "Download failed.",
        }),
      ),
      installWithProgress: () => Effect.die("unused"),
      pruneManagedVersions: Effect.void,
    }),
  );

const encoder = new TextEncoder();

const spawnerPrinting = (lines: ReadonlyArray<string>, exitCode: "never" | "now" = "never") =>
  ChildProcessSpawner.make(() =>
    Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(4242),
        exitCode:
          exitCode === "never" ? Effect.never : Effect.succeed(ChildProcessSpawner.ExitCode(1)),
        isRunning: Effect.succeed(exitCode === "never"),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.fromIterable(lines.map((line) => encoder.encode(`${line}\n`))).pipe(
          Stream.concat(exitCode === "never" ? Stream.never : Stream.empty),
        ),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }),
    ),
  );

const tunnelWith = (
  spawner: ReturnType<typeof ChildProcessSpawner.make>,
  resolved: "available" | "missing" = "available",
) =>
  GuestTunnel.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        relayClient(resolved),
        ManagedPolicy.layerTest(),
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
    ),
  );

const listen = Effect.succeed(43_210);

describe("GuestTunnel", () => {
  it("reads the quick tunnel address from cloudflared's banner", () => {
    expect(
      GuestTunnel.quickTunnelHostname(
        "2026-12-07T10:00:00Z INF |  https://quiet-river-1234.trycloudflare.com                 |",
      ),
    ).toBe("quiet-river-1234.trycloudflare.com");
    expect(
      GuestTunnel.quickTunnelHostname("INF Requesting new quick Tunnel on trycloudflare.com..."),
    ).toBe(undefined);
    expect(GuestTunnel.quickTunnelHostname("https://evil.example.com/x.trycloudflare.com")).toBe(
      undefined,
    );
  });

  it.effect("starts cloudflared and serves its hostname until stopped", () =>
    Effect.gen(function* () {
      const tunnel = yield* GuestTunnel.GuestTunnel;
      const host = yield* tunnel.start(listen);
      expect(host).toBe("quiet-river-1234.trycloudflare.com");
      expect(yield* tunnel.hostname).toBe(host);
      expect(yield* tunnel.start(listen)).toBe(host);
      yield* tunnel.stop;
      expect(yield* tunnel.hostname).toBe(null);
    }).pipe(
      Effect.provide(
        tunnelWith(
          spawnerPrinting([
            "INF Requesting new quick Tunnel on trycloudflare.com...",
            "INF |  https://quiet-river-1234.trycloudflare.com  |",
          ]),
        ),
      ),
    ),
  );

  it.effect("refuses with tunnel_unavailable when cloudflared cannot be installed", () =>
    Effect.gen(function* () {
      const tunnel = yield* GuestTunnel.GuestTunnel;
      const error = yield* Effect.flip(tunnel.start(listen));
      expect(error.reason).toBe("tunnel_unavailable");
      expect(yield* tunnel.hostname).toBe(null);
    }).pipe(
      Effect.provide(
        tunnelWith(
          ChildProcessSpawner.make(() => Effect.die("spawned without a binary")),
          "missing",
        ),
      ),
    ),
  );

  it.effect("refuses with tunnel_unavailable when cloudflared exits before an address", () =>
    Effect.gen(function* () {
      const tunnel = yield* GuestTunnel.GuestTunnel;
      const error = yield* Effect.flip(tunnel.start(listen));
      expect(error.reason).toBe("tunnel_unavailable");
    }).pipe(
      Effect.provide(tunnelWith(spawnerPrinting(["ERR failed to request quick Tunnel"], "now"))),
    ),
  );
});
