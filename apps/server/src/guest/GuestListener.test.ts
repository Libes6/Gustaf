// @effect-diagnostics globalFetchInEffect:off - Requests go to the real guest listener socket.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GuestListener from "./GuestListener.ts";
import * as GuestShareService from "./GuestShareService.ts";

const layerTest = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-guest-listener-" }),
  Layer.mock(GuestShareService.GuestShareService)({ check: () => Effect.void }),
).pipe(Layer.provideMerge(NodeServices.layer));

const writeBuiltApp = Effect.fn(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-guest-static-" });
  yield* fileSystem.makeDirectory(path.join(dir, ".vite"), { recursive: true });
  yield* fileSystem.makeDirectory(path.join(dir, "assets"), { recursive: true });
  yield* fileSystem.writeFileString(path.join(dir, "index.html"), "<!doctype html>guest");
  yield* fileSystem.writeFileString(path.join(dir, "favicon.ico"), "icon");
  yield* fileSystem.writeFileString(path.join(dir, "secret.txt"), "not for guests");
  yield* fileSystem.writeFileString(path.join(dir, "assets", "app-abc.js"), "built");
  yield* fileSystem.writeFileString(path.join(dir, "assets", "stray.js"), "unlisted");
  yield* fileSystem.writeFileString(
    path.join(dir, ".vite", "manifest.json"),
    JSON.stringify({ "index.html": { file: "assets/app-abc.js" } }),
  );
  return dir;
});

describe("GuestListener", () => {
  // The quick tunnel forwards anyone on the internet here, so nothing but the guest page may answer.
  it.effect("serves only the guest page, its built assets and the guest API", () =>
    Effect.gen(function* () {
      const staticDir = yield* writeBuiltApp();
      const config = yield* ServerConfig.ServerConfig;
      const guestShares = yield* GuestShareService.GuestShareService;
      const port = yield* GuestListener.listen(guestShares).pipe(
        Effect.provideService(ServerConfig.ServerConfig, { ...config, staticDir }),
      );
      const status = (pathname: string) =>
        Effect.promise(() => fetch(`http://127.0.0.1:${port}${pathname}`)).pipe(
          Effect.map((response) => response.status),
        );

      expect(yield* status("/guest")).toBe(200);
      expect(yield* status("/assets/app-abc.js")).toBe(200);
      expect(yield* status("/favicon.ico")).toBe(200);
      expect(yield* status("/api/guest/session")).toBe(204);

      for (const pathname of [
        "/",
        "/index.html",
        "/secret.txt",
        "/assets/stray.js",
        "/.vite/manifest.json",
        "/ws",
        "/mcp",
        "/pair",
        "/api/orchestration/threads",
        "/api/auth/session",
        "/.well-known/t3/environment",
      ]) {
        expect({ pathname, status: yield* status(pathname) }).toEqual({ pathname, status: 404 });
      }
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );
});
