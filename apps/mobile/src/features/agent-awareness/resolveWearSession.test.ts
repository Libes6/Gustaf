import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { resolveWearSession } from "./resolveWearSession";
const environmentId = EnvironmentId.make("phone");
const other = EnvironmentId.make("other");
const row = { environmentId, id: ThreadId.make("chat"), archivedAt: null };
const request = { environment: environmentId, thread: row.id };
const enabled = [{ environmentId, isEnabled: true }];
it("resolves a direct watch action after a cold start and reuses the listed thread on a cache hit", async () => {
  const load = vi.fn(async () => [row]);
  expect(await resolveWearSession(request, [], enabled, load)).toEqual(row);
  expect(await resolveWearSession(request, [row], enabled, load)).toEqual(row);
  expect(load).toHaveBeenCalledExactlyOnceWith(environmentId);
});
it("ignores archived threads, other environments and disabled connections", async () => {
  const load = vi.fn(async () => [
    { ...row, archivedAt: "yesterday" },
    { ...row, environmentId: other },
  ]);
  expect(await resolveWearSession(request, [], enabled, load)).toBeUndefined();
  expect(
    await resolveWearSession(request, [row], [{ environmentId, isEnabled: false }], load),
  ).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
});
