// @effect-diagnostics nodeBuiltinImport:off -- exercises the actual stdio boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import { assert, it } from "@effect/vitest";
import { automationStdio } from "./automationStdio.ts";

it("retires discovery and replays initialization once before queued tool calls", async () => {
  const fixture = `
    let ready = false;
    require("node:readline").createInterface({input:process.stdin}).on("line", line => {
      const {method,id} = JSON.parse(line);
      if (method === "notifications/initialized") {ready = true; return}
      console.log(JSON.stringify({id,result:{protocolVersion:"test",tools:[],pid:process.pid,ready}}))
    });
    process.stdin.on("end", () => console.error("retired"));
  `;
  const proc = NodeChildProcess.spawn(process.execPath, [
    "-e",
    automationStdio.replace("5000);", "0);"),
    "--",
    process.execPath,
    "-e",
    fixture,
  ]);
  const exited = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
  const lines = NodeReadline.createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const retired = new Promise<void>((resolve) => proc.stderr.once("data", () => resolve()));
  const send = (method: string, id?: number) =>
    proc.stdin.write(JSON.stringify({ method, id }) + "\n");
  const read = async () => JSON.parse((await lines.next()).value ?? "");
  try {
    send("server/discover", 0);
    await read();
    send("initialize", 1);
    const first = await read();
    send("notifications/initialized");
    send("tools/list", 2);
    assert.equal((await read()).id, 2);
    await retired;
    send("ping", 5);
    assert.deepEqual(await read(), { jsonrpc: "2.0", id: 5, result: {} });
    send("tools/call", 3);
    send("tools/call", 4);
    const a = await read();
    const b = await read();
    assert.deepEqual([a.id, b.id], [3, 4]);
    assert.isTrue(a.result.ready);
    assert.notEqual(a.result.pid, first.result.pid);
    assert.equal(a.result.pid, b.result.pid);
  } finally {
    proc.stdin.end();
    await exited;
  }
});
