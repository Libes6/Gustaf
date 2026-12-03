import { describe, expect, it } from "vite-plus/test";
import {
  EMPTY_TAB_SELECTION,
  pruneTabSelection,
  selectTab,
  type TabSelection,
} from "./rightPanelTabSelection";

const IDS = ["tab-1", "tab-2", "tab-3", "tab-4", "tab-5"] as const;

describe("rightPanelTabSelection", () => {
  it("defines an empty initial selection", () => {
    expect([...EMPTY_TAB_SELECTION.selected]).toEqual([]);
    expect(EMPTY_TAB_SELECTION.anchorId).toBeNull();
  });

  describe("single mode", () => {
    it("clears selected tabs and sets anchorId without mutating the input set", () => {
      const initialSelected = new Set(["tab-1", "tab-3"]);
      const current: TabSelection = { selected: initialSelected, anchorId: "tab-1" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-4",
        mode: "single",
      });

      expect([...next.selected]).toEqual([]);
      expect(next.anchorId).toBe("tab-4");
      expect(next.selected).not.toBe(initialSelected);
      expect(next.selected).not.toBe(EMPTY_TAB_SELECTION.selected);
      expect([...initialSelected]).toEqual(["tab-1", "tab-3"]);
    });

    it("returns a fresh Set even when selection was already empty", () => {
      const current: TabSelection = { selected: new Set(), anchorId: "tab-2" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-2",
        mode: "single",
      });

      expect([...next.selected]).toEqual([]);
      expect(next.anchorId).toBe("tab-2");
      expect(next.selected).not.toBe(current.selected);
    });
  });

  describe("toggle mode", () => {
    it("selects clickedId when selection is empty and anchor is null", () => {
      const next = selectTab({
        ids: IDS,
        current: EMPTY_TAB_SELECTION,
        clickedId: "tab-2",
        mode: "toggle",
      });

      expect([...next.selected]).toEqual(["tab-2"]);
      expect(next.anchorId).toBe("tab-2");
      expect(next.selected).not.toBe(EMPTY_TAB_SELECTION.selected);
    });

    it("includes the anchor tab when toggling from an empty selection with a valid different anchor", () => {
      const current: TabSelection = { selected: new Set(), anchorId: "tab-2" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-4",
        mode: "toggle",
      });

      expect(new Set(next.selected)).toEqual(new Set(["tab-2", "tab-4"]));
      expect(next.anchorId).toBe("tab-4");
      expect(next.selected).not.toBe(current.selected);
      expect([...current.selected]).toEqual([]);
    });

    it("selects only clickedId when toggling the existing anchor on an empty selection", () => {
      const current: TabSelection = { selected: new Set(), anchorId: "tab-2" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-2",
        mode: "toggle",
      });

      expect([...next.selected]).toEqual(["tab-2"]);
      expect(next.anchorId).toBe("tab-2");
    });

    it("ignores a stale anchor not in ids when toggling from an empty selection", () => {
      const current: TabSelection = { selected: new Set(), anchorId: "removed-tab" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-3",
        mode: "toggle",
      });

      expect([...next.selected]).toEqual(["tab-3"]);
      expect(next.anchorId).toBe("tab-3");
    });

    it("adds absent ids and removes present ids while updating anchorId without mutating input", () => {
      const initialSelected = new Set(["tab-1", "tab-3"]);
      const current: TabSelection = { selected: initialSelected, anchorId: "tab-1" };

      const added = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-5",
        mode: "toggle",
      });
      expect(new Set(added.selected)).toEqual(new Set(["tab-1", "tab-3", "tab-5"]));
      expect(added.anchorId).toBe("tab-5");
      expect(added.selected).not.toBe(initialSelected);
      expect([...initialSelected]).toEqual(["tab-1", "tab-3"]);

      const removed = selectTab({
        ids: IDS,
        current: added,
        clickedId: "tab-3",
        mode: "toggle",
      });
      expect(new Set(removed.selected)).toEqual(new Set(["tab-1", "tab-5"]));
      expect(removed.anchorId).toBe("tab-3");
      expect(removed.selected).not.toBe(added.selected);

      const emptied = selectTab({
        ids: IDS,
        current: { selected: new Set(["tab-1"]), anchorId: "tab-1" },
        clickedId: "tab-1",
        mode: "toggle",
      });
      expect([...emptied.selected]).toEqual([]);
      expect(emptied.anchorId).toBe("tab-1");
    });
  });

  describe("range mode", () => {
    it("selects a forward inclusive range, replaces prior selection, and preserves anchorId", () => {
      const initialSelected = new Set(["tab-5"]);
      const current: TabSelection = { selected: initialSelected, anchorId: "tab-2" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-4",
        mode: "range",
      });

      expect(new Set(next.selected)).toEqual(new Set(["tab-2", "tab-3", "tab-4"]));
      expect(next.anchorId).toBe("tab-2");
      expect(next.selected).not.toBe(initialSelected);
      expect([...initialSelected]).toEqual(["tab-5"]);
    });

    it("selects a reversed inclusive range when clickedId precedes anchorId", () => {
      const current: TabSelection = { selected: new Set(["tab-1"]), anchorId: "tab-4" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-2",
        mode: "range",
      });

      expect(new Set(next.selected)).toEqual(new Set(["tab-2", "tab-3", "tab-4"]));
      expect(next.anchorId).toBe("tab-4");
    });

    it("selects only the anchor tab when clickedId equals anchorId", () => {
      const current: TabSelection = { selected: new Set(["tab-1", "tab-2"]), anchorId: "tab-3" };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-3",
        mode: "range",
      });

      expect([...next.selected]).toEqual(["tab-3"]);
      expect(next.anchorId).toBe("tab-3");
    });

    it("pivots consecutive range clicks around the preserved anchor", () => {
      const first = selectTab({
        ids: IDS,
        current: { selected: new Set(), anchorId: "tab-3" },
        clickedId: "tab-5",
        mode: "range",
      });
      expect(new Set(first.selected)).toEqual(new Set(["tab-3", "tab-4", "tab-5"]));
      expect(first.anchorId).toBe("tab-3");

      const second = selectTab({
        ids: IDS,
        current: first,
        clickedId: "tab-1",
        mode: "range",
      });
      expect(new Set(second.selected)).toEqual(new Set(["tab-1", "tab-2", "tab-3"]));
      expect(second.anchorId).toBe("tab-3");
    });

    it("falls back to toggle behavior when anchorId is null", () => {
      const added = selectTab({
        ids: IDS,
        current: EMPTY_TAB_SELECTION,
        clickedId: "tab-3",
        mode: "range",
      });
      expect([...added.selected]).toEqual(["tab-3"]);
      expect(added.anchorId).toBe("tab-3");

      const removed = selectTab({
        ids: IDS,
        current: { selected: new Set(["tab-2", "tab-3"]), anchorId: null },
        clickedId: "tab-3",
        mode: "range",
      });
      expect([...removed.selected]).toEqual(["tab-2"]);
      expect(removed.anchorId).toBe("tab-3");
    });

    it("falls back to toggle behavior when anchorId is not in ids", () => {
      const current: TabSelection = {
        selected: new Set(["tab-1"]),
        anchorId: "missing-tab",
      };

      const next = selectTab({
        ids: IDS,
        current,
        clickedId: "tab-4",
        mode: "range",
      });

      expect(new Set(next.selected)).toEqual(new Set(["tab-1", "tab-4"]));
      expect(next.anchorId).toBe("tab-4");
    });
  });

  describe("unknown clickedId", () => {
    it("returns current unchanged for single, toggle, and range modes", () => {
      const current: TabSelection = { selected: new Set(["tab-1"]), anchorId: "tab-1" };

      expect(selectTab({ ids: IDS, current, clickedId: "missing", mode: "single" })).toBe(current);
      expect(selectTab({ ids: IDS, current, clickedId: "missing", mode: "toggle" })).toBe(current);
      expect(selectTab({ ids: IDS, current, clickedId: "missing", mode: "range" })).toBe(current);
    });
  });

  describe("pruneTabSelection", () => {
    it("returns the exact same object when nothing changed", () => {
      expect(pruneTabSelection(EMPTY_TAB_SELECTION, IDS)).toBe(EMPTY_TAB_SELECTION);

      const nonEmpty: TabSelection = { selected: new Set(["tab-1", "tab-3"]), anchorId: "tab-3" };
      expect(pruneTabSelection(nonEmpty, ["tab-3", "tab-0", "tab-1"])).toBe(nonEmpty);

      const anchorOnly: TabSelection = { selected: new Set(), anchorId: "tab-2" };
      expect(pruneTabSelection(anchorOnly, IDS)).toBe(anchorOnly);
    });

    it("drops removed ids while preserving remaining ids and valid anchor without mutating input", () => {
      const initialSelected = new Set(["tab-1", "tab-2", "tab-4"]);
      const current: TabSelection = { selected: initialSelected, anchorId: "tab-1" };

      const pruned = pruneTabSelection(current, ["tab-1", "tab-4", "tab-5"]);

      expect(new Set(pruned.selected)).toEqual(new Set(["tab-1", "tab-4"]));
      expect(pruned.anchorId).toBe("tab-1");
      expect(pruned.selected).not.toBe(initialSelected);
      expect([...initialSelected]).toEqual(["tab-1", "tab-2", "tab-4"]);
    });

    it("resets anchorId to null with a new Set when only the anchor vanished", () => {
      const initialSelected = new Set(["tab-1", "tab-3"]);
      const current: TabSelection = { selected: initialSelected, anchorId: "tab-2" };

      const pruned = pruneTabSelection(current, ["tab-1", "tab-3"]);

      expect(new Set(pruned.selected)).toEqual(new Set(["tab-1", "tab-3"]));
      expect(pruned.anchorId).toBeNull();
      expect(pruned).not.toBe(current);
      expect(pruned.selected).not.toBe(initialSelected);
    });

    it("clears both vanished selection ids and vanished anchor when ids become empty", () => {
      const current: TabSelection = { selected: new Set(["tab-1", "tab-2"]), anchorId: "tab-2" };

      const pruned = pruneTabSelection(current, []);

      expect([...pruned.selected]).toEqual([]);
      expect(pruned.anchorId).toBeNull();
      expect(pruned.selected).not.toBe(current.selected);
    });
  });
});
