import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServer } from "effect/http";
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";

import * as ServerConfig from "../config.ts";
import * as ServerHttp from "../http.ts";
import { guardHttpResponseWriteErrors } from "../httpResponseErrorGuard.ts";
import * as GuestShareService from "./GuestShareService.ts";
import * as GuestHttp from "./http.ts";

export class GuestListenerError extends Schema.TaggedError<GuestListenerError>()(
  "GuestListenerError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not serve the guest web application.";
  }
}

export const listen = Effect.fn("GuestListener.listen")(
  function* (guestShares: GuestShareService.GuestShareService["Service"]) {
    const config = yield* ServerConfig.ServerConfig;
    const staticDir = config.staticDir ?? (yield* ServerConfig.resolveStaticDir());
    if (!staticDir) {
      return yield* new GuestListenerError({ cause: "Missing built web application" });
    }

    const routes = Layer.merge(
      GuestHttp.layerForQuickTunnel.pipe(
        Layer.provide(Layer.succeed(GuestShareService.GuestShareService, guestShares)),
      ),
      ServerHttp.layerGuestStaticRoute(staticDir),
    );
    const context = yield* HttpRouter.serve(routes, {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(
        NodeHttpServer.layer(() => guardHttpResponseWriteErrors(NodeHttp.createServer()), {
          host: "127.0.0.1",
          port: 0,
          gracefulShutdownTimeout: "1 second",
          websocket: { maxPayload: 1024 },
        }),
      ),
      Layer.build,
      Effect.mapError((cause) => new GuestListenerError({ cause })),
    );
    const { address } = Context.get(context, HttpServer.HttpServer);
    if (typeof address === "string" || !("port" in address)) {
      return yield* new GuestListenerError({ cause: "Expected a TCP listener" });
    }
    return address.port;
  },
  (effect, guestShares) =>
    Effect.provideService(effect, GuestShareService.GuestShareService, guestShares),
);
