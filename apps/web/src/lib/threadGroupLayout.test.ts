import { describe, expect, it } from "vite-plus/test";

import { clusterThreadsByGroup } from "./threadGroupLayout";

const thread = (id: string, groupId?: string) => ({
  id,
  group: groupId ? { id: groupId, name: groupId } : null,
});

describe("clusterThreadsByGroup", () => {
  it("leaves the list alone while groups are off", () => {
    const threads = [thread("a", "g"), thread("b"), thread("c", "g")];
    expect(clusterThreadsByGroup(threads, false)).toBe(threads);
  });

  it("pulls later members up to the first one and keeps everyone else in place", () => {
    expect(
      clusterThreadsByGroup(
        [thread("a"), thread("b", "pay"), thread("c"), thread("d", "pay"), thread("e", "docs")],
        true,
      ).map((entry) => entry.id),
    ).toEqual(["a", "b", "d", "c", "e"]);
  });
});
