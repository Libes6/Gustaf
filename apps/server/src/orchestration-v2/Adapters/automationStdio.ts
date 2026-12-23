// Codex keeps the discovery transport open for the lifetime of a native thread.
// Only retire a discovery-only child. Once used, it may own tabs or device state.
export const automationStdio = String.raw`
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const [command, ...args] = process.argv.slice(1);
let child, init, initialized, timer, replay, used = false, catalogReady = false;
const pending = new Map(), paged = new Set();
const discovery = new Set(["initialize","ping","server/discover","tools/list","resources/list","resources/templates/list","prompts/list"]);
function retireWhenIdle() {
  clearTimeout(timer);
  if (!used && initialized && init?.version && catalogReady && !replay && !pending.size && !paged.size && child) {
    timer = setTimeout(close, 5000);
  }
}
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
        for (const queued of replay) send(proc, queued);
        replay = undefined;
        retireWhenIdle();
        return;
      }
      if (msg && msg.method && msg.id != null) used = true;
      if (msg && !msg.method && pending.has(msg.id)) {
        const method = pending.get(msg.id);
        pending.delete(msg.id);
        if (method === "initialize" && msg.result) init.version = msg.result.protocolVersion;
        if (msg.result?.nextCursor) paged.add(method);
        else paged.delete(method);
        if (method === "tools/list" && Array.isArray(msg.result?.tools)) catalogReady = true;
        retireWhenIdle();
      }
    }
    process.stdout.write(line + "\n");
  });
}
const input = createInterface({input:process.stdin});
input.on("line", line => {
  if (!used) {
    const msg = JSON.parse(line);
    if (!child && initialized && msg.method === "ping") {
      process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:msg.id,result:{}}) + "\n");
      return;
    }
    clearTimeout(timer);
    if (msg.method === "notifications/initialized") initialized = line;
    else if (msg.method === "notifications/cancelled") {
      pending.delete(msg.params?.requestId);
      if (!child) return;
    } else if (discovery.has(msg.method)) {
      if (msg.method === "initialize") init = {id:msg.id, line};
      if (msg.id != null) pending.set(msg.id, msg.method);
    } else {
      used = true;
      pending.clear();
    }
  }
  if (replay) { replay.push(line); return; }
  if (!child && initialized) {
    replay = [line];
    start();
    send(child, init.line);
    return;
  }
  if (!child) start();
  if (!used) retireWhenIdle();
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
