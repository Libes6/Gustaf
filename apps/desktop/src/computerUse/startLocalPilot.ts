// @effect-diagnostics globalTimers:off -- Socket activation runs at Electron boot outside the Effect runtime.
// @effect-diagnostics nodeBuiltinImport:off -- The optional model runs alongside Electron before the server starts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import { app } from "electron";

export function startLocalPilot() {
  const dir =
    process.env.GUSTAF_LOCAL_PILOT_DIR ?? NodePath.join(app.getPath("appData"), "Gustaf", "pilot");
  if (
    !dir ||
    !NodePath.isAbsolute(dir) ||
    process.env.GUSTAF_COMPUTER_SOCKET ||
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Runs at Electron boot before the Effect runtime.
    process.platform !== "darwin" ||
    process.env.ELECTRON_RUN_AS_NODE === "1"
  )
    return;
  const binary = NodePath.join(dir, "llama-b13358/llama-server");
  const model = NodePath.join(dir, "Qwen3-VL-2B-Instruct-Q8_0.gguf");
  const projector = NodePath.join(dir, "mmproj-Qwen3-VL-2B-Instruct-Q8_0.gguf");
  if (![binary, model, projector].every((file) => NodeFS.existsSync(file))) return;
  const temp = NodeFS.mkdtempSync("/tmp/gustaf-pilot-");
  const socket = NodePath.join(temp, "model.sock");
  const launch = (target: string) =>
    NodeChildProcess.spawn(
      binary,
      [
        "--host",
        target,
        "-m",
        model,
        "--mmproj",
        projector,
        "--offline",
        "--no-webui",
        "--no-slots",
        "-np",
        "1",
        "-c",
        "4096",
        "--image-min-tokens",
        "64",
        "--image-max-tokens",
        "384",
        "--alias",
        "local",
        "--no-warmup",
        "--log-disable",
      ],
      {
        cwd: dir,
        env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR },
        stdio: "ignore",
      },
    );
  let current: { child: NodeChildProcess.ChildProcess; target: string } | undefined;
  let idle: NodeJS.Timeout | undefined;
  let clients = 0;
  let generation = 0;
  const stop = () => {
    clearTimeout(idle);
    current?.child.kill();
    current = undefined;
  };
  // Keep the advertised socket stable across restarts. The model has a private socket per generation.
  const server = NodeNet.createServer({ pauseOnConnect: true }, (client) => {
    clearTimeout(idle);
    clients++;
    if (!current) {
      const target = NodePath.join(temp, String(++generation) + ".sock");
      const child = launch(target);
      current = { child, target };
      child.once("error", () => {
        if (current?.child === child) current = undefined;
      });
      child.once("close", () => {
        if (current?.child === child) current = undefined;
        NodeFS.rmSync(target, { force: true });
      });
    }
    const instance = current;
    let upstream: NodeNet.Socket | undefined;
    let retry: NodeJS.Timeout | undefined;
    const deadline = performance.now() + 8000;
    client.on("error", () => client.destroy());
    client.once("close", () => {
      clearTimeout(retry);
      upstream?.destroy();
      if (--clients === 0 && server.listening) idle = setTimeout(stop, 120_000);
    });
    const check = () => {
      if (client.destroyed) return;
      if (current !== instance || performance.now() >= deadline) {
        client.destroy();
        return;
      }
      const later = () => {
        if (!client.destroyed) retry = setTimeout(check, 75);
      };
      const req = NodeHttp.get(
        { socketPath: instance.target, path: "/health", agent: false },
        (res) => {
          res.resume();
          if (client.destroyed || current !== instance) return client.destroy();
          if (res.statusCode !== 200) {
            later();
            return;
          }
          upstream = NodeNet.createConnection(instance.target);
          upstream.on("error", () => client.destroy());
          upstream.once("close", () => client.end());
          client.pipe(upstream);
          upstream.pipe(client);
        },
      );
      req.setTimeout(1000, () => req.destroy(new Error("Pilot readiness timed out")));
      req.once("error", later);
    };
    check();
  });
  const shutdown = () => {
    server.close();
    stop();
    delete process.env.GUSTAF_COMPUTER_SOCKET;
    NodeFS.rmSync(temp, { recursive: true, force: true });
  };
  server.once("error", shutdown);
  server.listen(socket);
  process.env.GUSTAF_COMPUTER_SOCKET = socket;
  app.once("will-quit", shutdown);
}
