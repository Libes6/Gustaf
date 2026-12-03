import { describe, expect, it } from "vite-plus/test";

import { advanceHibernation, PREVIEW_HIBERNATE_AFTER_MS } from "./previewHibernation";

const empty = { lastActiveAt: new Map<string, number>(), hibernated: new Set<string>() };
const tab = (runtimeTabId: string, pinned = false) => ({ runtimeTabId, pinned });

describe("advanceHibernation", () => {
  it("starts the idle clock when a tab is first seen", () => {
    const state = advanceHibernation({
      candidates: [tab("a")],
      activeIds: new Set(),
      previous: empty,
      now: 1_000,
    });
    expect(state.hibernated.size).toBe(0);
    expect(state.lastActiveAt.get("a")).toBe(1_000);
  });

  it("hibernates a tab idle for the full window and keeps shown or pinned ones", () => {
    const first = advanceHibernation({
      candidates: [tab("idle"), tab("shown"), tab("pinned", true)],
      activeIds: new Set(["shown"]),
      previous: empty,
      now: 0,
    });
    const later = advanceHibernation({
      candidates: [tab("idle"), tab("shown"), tab("pinned", true)],
      activeIds: new Set(["shown"]),
      previous: first,
      now: PREVIEW_HIBERNATE_AFTER_MS,
    });
    expect([...later.hibernated]).toEqual(["idle"]);
  });

  it("restarts the clock when a tab is shown again, and forgets closed tabs", () => {
    const first = advanceHibernation({
      candidates: [tab("a"), tab("gone")],
      activeIds: new Set(),
      previous: empty,
      now: 0,
    });
    const woken = advanceHibernation({
      candidates: [tab("a")],
      activeIds: new Set(["a"]),
      previous: first,
      now: PREVIEW_HIBERNATE_AFTER_MS + 1,
    });
    expect(woken.hibernated.size).toBe(0);
    expect(woken.lastActiveAt.has("gone")).toBe(false);
    const left = advanceHibernation({
      candidates: [tab("a")],
      activeIds: new Set(),
      previous: woken,
      now: PREVIEW_HIBERNATE_AFTER_MS + 2,
    });
    expect(left.hibernated.size).toBe(0);
  });
});
