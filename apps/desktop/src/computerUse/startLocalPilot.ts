// @effect-diagnostics nodeBuiltinImport:off -- The optional model runs alongside Electron before the server starts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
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
  const child = NodeChildProcess.spawn(
    binary,
    [
      "--host",
      socket,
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
      "--sleep-idle-seconds",
      "180",
      "--log-disable",
    ],
    {
      cwd: dir,
      env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin", TMPDIR: process.env.TMPDIR },
      stdio: "ignore",
    },
  );
  process.env.GUSTAF_COMPUTER_SOCKET = socket;
  const stop = () => {
    child.kill();
  };
  app.once("will-quit", stop);
  child.once("error", () => {
    delete process.env.GUSTAF_COMPUTER_SOCKET;
  });
  child.once("close", () => {
    app.removeListener("will-quit", stop);
    delete process.env.GUSTAF_COMPUTER_SOCKET;
    NodeFS.rmSync(temp, { recursive: true, force: true });
  });
}
