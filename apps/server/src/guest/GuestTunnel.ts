import { GuestShareCreateError } from "@t3tools/contracts";
import * as RelayClient from "@t3tools/shared/relayClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import type { GuestListenerError } from "./GuestListener.ts";

const START_TIMEOUT = "20 seconds";

const startupFailed = new GuestShareCreateError({ reason: "tunnel_unavailable" });

type Listen = Effect.Effect<number, GuestListenerError, Scope.Scope>;

export class GuestTunnel extends Context.Service<
  GuestTunnel,
  {
    readonly hostname: Effect.Effect<string | null>;
    readonly start: (listen: Listen) => Effect.Effect<string, GuestShareCreateError>;
    readonly stop: Effect.Effect<void>;
  }
>()("t3/guest/GuestTunnel") {}

export function quickTunnelHostname(line: string): string | undefined {
  return /(?:^|\s)https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=\s|$)/i
    .exec(line)?.[1]
    ?.toLowerCase();
}

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const relayClient = yield* RelayClient.RelayClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const serviceScope = yield* Scope.Scope;
  const hostname = yield* Ref.make<string | null>(null);
  let session: Scope.Closeable | undefined;

  const runAttempt = Effect.fn("GuestTunnel.runAttempt")(
    function* (
      command: ChildProcess.Command,
      ready: Deferred.Deferred<string, GuestShareCreateError>,
    ) {
      const child = yield* spawner.spawn(command);
      const address = yield* Deferred.make<string>();
      const output = yield* Stream.merge(
        child.stderr.pipe(Stream.decodeText(), Stream.splitLines),
        child.stdout.pipe(Stream.decodeText(), Stream.splitLines),
      ).pipe(
        Stream.runForEach((line) => {
          const host = quickTunnelHostname(line);
          return host ? Deferred.succeed(address, host) : Effect.void;
        }),
        Effect.andThen(Effect.fail(startupFailed)),
        Effect.forkScoped,
      );
      const host = yield* Effect.raceFirst(
        Deferred.await(address),
        Effect.raceFirst(
          Fiber.join(output),
          Effect.andThen(child.exitCode, Effect.fail(startupFailed)),
        ),
      ).pipe(Effect.timeout(START_TIMEOUT));
      yield* Ref.set(hostname, host);
      yield* Deferred.succeed(ready, host);
      yield* Effect.raceFirst(child.exitCode, Fiber.join(output));
    },
    Effect.scoped,
    Effect.ensuring(Ref.set(hostname, null)),
  );

  const stop = Effect.fn("GuestTunnel.stop")(function* () {
    const running = session;
    session = undefined;
    if (running) yield* Scope.close(running, Exit.void);
  });

  const start = Effect.fn("GuestTunnel.start")(function* (listen: Listen) {
    if (!ManagedLimits.allowsConnect(policy)) {
      return yield* new GuestShareCreateError({ reason: "disabled" });
    }
    if (session !== undefined) {
      const current = yield* Ref.get(hostname);
      return current ?? (yield* startupFailed);
    }

    const resolved = yield* relayClient.resolve;
    const client =
      resolved.status === "available"
        ? resolved
        : yield* relayClient.install.pipe(Effect.mapError(() => startupFailed));

    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(serviceScope);
        session = scope;
        const ready = yield* Deferred.make<string, GuestShareCreateError>();
        const run = Effect.gen(function* () {
          const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "gustaf-guest-" });
          const config = path.join(directory, "config.yml");
          yield* fileSystem.writeFileString(config, "{}\n");
          const port = yield* listen;
          // Use only the guest origin even when the host has cloudflared settings for other tunnels.
          const childEnv = Object.fromEntries(
            Object.entries(process.env).filter(([name]) => !/^(TUNNEL_|CLOUDFLARED_)/i.test(name)),
          );
          const command = ChildProcess.make(
            client.executablePath,
            ["tunnel", "--config", config, "--no-autoupdate", "--url", `http://127.0.0.1:${port}`],
            { env: childEnv, forceKillAfter: "2 seconds" },
          );
          let delay = 1000;
          while (true) {
            yield* runAttempt(command, ready).pipe(Effect.ignore);
            if (!(yield* Deferred.isDone(ready))) {
              yield* Deferred.fail(ready, startupFailed);
              return;
            }
            yield* Effect.sleep(delay);
            delay = Math.min(delay * 2, 30_000);
          }
        }).pipe(Effect.catch(() => Deferred.fail(ready, startupFailed)));
        yield* restore(run).pipe(Effect.provideService(Scope.Scope, scope), Effect.forkIn(scope));
        return yield* restore(Deferred.await(ready)).pipe(
          Effect.timeout(START_TIMEOUT),
          Effect.mapError(() => startupFailed),
          Effect.onExit((exit) => (Exit.isFailure(exit) ? stop() : Effect.void)),
        );
      }),
    );
  });

  return GuestTunnel.of({ hostname: Ref.get(hostname), start, stop: stop() });
});

export const layer = Layer.effect(GuestTunnel, make);
