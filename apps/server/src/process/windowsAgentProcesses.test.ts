import { ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { listenerThreads } from "./windowsAgentProcesses.ts";

it("attributes descendants to a live agent and ignores the CLI, reused parents and cycles", () => {
  const thread = ThreadId.make("agent");
  const rows = ["10 1 200", "11 10 300", "12 11 400", "13 10 100", "14 15 600", "15 14 600"].join(
    "\n",
  );
  expect(listenerThreads(rows, [10, 12, 13, 14], new Map([[10, thread]]))).toEqual(
    new Map([[12, thread]]),
  );
});
