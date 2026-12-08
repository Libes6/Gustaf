import { ThreadId } from "@t3tools/contracts";
import { windowsPowerShellPath } from "@t3tools/shared/windowsSystem";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as ProcessRunner from "../processRunner.ts";

const roots = new Map<
  number,
  { threadId: ThreadId; handle: ChildProcessSpawner.ChildProcessHandle }
>();

export const track = (handle: ChildProcessSpawner.ChildProcessHandle, threadId: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const root = { threadId: ThreadId.make(threadId), handle };
      roots.set(handle.pid, root);
      return root;
    }),
    (root) =>
      Effect.sync(() => {
        if (roots.get(handle.pid) === root) roots.delete(handle.pid);
      }),
  );

export function listenerThreads(
  rows: string,
  listeners: readonly number[],
  active: ReadonlyMap<number, ThreadId>,
) {
  const processes = new Map<number, { parent: number; born: number }>();
  for (const line of rows.split(/\r?\n/)) {
    const match = /^(\d+) (\d+) (\d+)$/.exec(line.trim());
    if (match)
      processes.set(Number(match[1]), { parent: Number(match[2]), born: Number(match[3]) });
  }
  const result = new Map<number, ThreadId>();
  for (const pid of listeners) {
    if (active.has(pid)) continue;
    let current = processes.get(pid);
    const seen = new Set([pid]);
    while (current && !seen.has(current.parent)) {
      const parent = processes.get(current.parent);
      if (!parent || parent.born > current.born) break;
      const thread = active.get(current.parent);
      if (thread) {
        result.set(pid, thread);
        break;
      }
      seen.add(current.parent);
      current = parent;
    }
  }
  return result;
}

export const owners = Effect.fn("windowsAgentProcesses.owners")(function* (
  runner: ProcessRunner.ProcessRunner["Service"],
  env: NodeJS.ProcessEnv,
  listeners: readonly number[],
) {
  if (!roots.size || !listeners.length) return new Map<number, ThreadId>();
  const candidates = [...roots];
  const snapshot = yield* runner.run({
    command: windowsPowerShellPath(env),
    args: [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId,$_.ParentProcessId,([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }",
    ],
    timeout: Duration.seconds(5),
    maxOutputBytes: 1024 * 1024,
  });
  const active = new Map<number, ThreadId>();
  for (const [pid, root] of candidates) {
    if (
      roots.get(pid) === root &&
      (yield* root.handle.isRunning.pipe(Effect.orElseSucceed(() => false)))
    )
      active.set(pid, root.threadId);
  }
  return listenerThreads(snapshot.code === 0 ? snapshot.stdout : "", listeners, active);
});
