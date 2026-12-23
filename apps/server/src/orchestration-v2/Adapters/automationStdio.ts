// Codex keeps the discovery transport open for the lifetime of a native thread.
// Only retire a discovery-only child. Once used, it may own tabs or device state.
export const automationStdio = String.raw`
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const [command, ...args] = process.argv.slice(1);
let child, init, initialized, catalog, timer, replay, used = false;
function send(proc, line) {
  proc.stdin.write(line + "\n");
}
function stop(proc) {
  proc.stdin.end();
  const force = setTimeout(() => proc.kill("SIGKILL"), 2000);
  proc.once("exit", () => clearTimeout(force));
}
function close() {
  clearTimeout(timer);
  if (child) stop(child);
  child = undefined;
}
function start() {
  const proc = spawn(command, args, {stdio: ["pipe","pipe","inherit"]});
  child = proc;
  proc.stdin.on("error", () => {});
  proc.on("error", () => process.exit(1));
  proc.on("exit", code => { if (proc === child) process.exit(code || 1); });
  createInterface({input:proc.stdout}).on("line", line => {
    if (proc !== child) return;
    if (!used || replay) {
      let msg;
      try { msg = JSON.parse(line); } catch { used = true; }
      if (replay && msg && msg.id === init.id && !msg.method) {
        if (!msg.result || msg.result.protocolVersion !== init.version) {
          proc.kill();
          process.exit(1);
        }
        send(proc, initialized);
        for (const pending of replay) send(proc, pending);
        replay = undefined;
        return;
      }
      if (msg && msg.method && msg.id != null) used = true;
      if (msg && init && msg.id === init.id && msg.result) init.version = msg.result.protocolVersion;
      if (!used && initialized && init?.version && msg?.id === catalog && catalog != null &&
          Array.isArray(msg.result?.tools) && !msg.result.nextCursor) {
        clearTimeout(timer);
        timer = setTimeout(() => { if (!used && child === proc) close(); }, 5000);
      }
    }
    process.stdout.write(line + "\n");
  });
}
const input = createInterface({input:process.stdin});
input.on("line", line => {
  if (replay) { used = true; replay.push(line); return; }
  if (!child && initialized) {
    const request = JSON.parse(line);
    if (request.method === "ping") {
      process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:request.id,result:{}}) + "\n");
      return;
    }
    used = request.method !== "tools/list";
    if (!used) catalog = request.id;
    replay = [line];
    start();
    send(child, init.line);
    return;
  }
  if (!child) start();
  if (!used) {
    const msg = JSON.parse(line);
    if (msg.method === "initialize") init = {id:msg.id, line};
    else if (msg.method === "notifications/initialized") initialized = line;
    else if (msg.method === "tools/list") catalog = msg.id;
    else if (!["ping", "server/discover", "resources/list", "resources/templates/list", "prompts/list"].includes(msg.method)) used = true;
  }
  send(child, line);
});
input.on("close", close);
for (const signal of ["SIGINT","SIGTERM"]) process.on(signal, () => { input.close(); process.stdin.destroy(); });
`;

export function automationLaunchArgs(command: string, args: readonly string[]) {
  return [
    "-c",
    'script=$1; shift; if command -v node >/dev/null; then exec node -e "$script" -- "$@"; fi; exec "$@"',
    "gustaf-discovery",
    automationStdio,
    command,
    ...args,
  ];
}
