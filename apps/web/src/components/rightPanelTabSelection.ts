export interface TabSelection {
  readonly selected: ReadonlySet<string>;
  readonly anchorId: string | null;
}

export const EMPTY_TAB_SELECTION: TabSelection = {
  selected: new Set(),
  anchorId: null,
};

function toggleSelection(
  ids: readonly string[],
  current: TabSelection,
  clickedId: string,
): TabSelection {
  const next = new Set(current.selected);
  if (next.has(clickedId)) {
    next.delete(clickedId);
  } else {
    if (
      current.selected.size === 0 &&
      current.anchorId !== null &&
      current.anchorId !== clickedId &&
      ids.includes(current.anchorId)
    ) {
      next.add(current.anchorId);
    }
    next.add(clickedId);
  }
  return {
    selected: next,
    anchorId: clickedId,
  };
}

export function selectTab(input: {
  readonly ids: readonly string[];
  readonly current: TabSelection;
  readonly clickedId: string;
  readonly mode: "toggle" | "range" | "single";
}): TabSelection {
  const { ids, current, clickedId, mode } = input;
  const clickedIndex = ids.indexOf(clickedId);
  if (clickedIndex === -1) {
    return current;
  }

  if (mode === "single") {
    return {
      selected: new Set(),
      anchorId: clickedId,
    };
  }

  if (mode === "toggle") {
    return toggleSelection(ids, current, clickedId);
  }

  const anchorIndex = current.anchorId === null ? -1 : ids.indexOf(current.anchorId);
  if (anchorIndex === -1) {
    return toggleSelection(ids, current, clickedId);
  }

  const start = Math.min(anchorIndex, clickedIndex);
  const end = Math.max(anchorIndex, clickedIndex);
  return {
    selected: new Set(ids.slice(start, end + 1)),
    anchorId: current.anchorId,
  };
}

export function pruneTabSelection(current: TabSelection, ids: readonly string[]): TabSelection {
  if (current.selected.size === 0 && current.anchorId === null) {
    return current;
  }

  const present = new Set(ids);
  const nextAnchorId =
    current.anchorId !== null && present.has(current.anchorId) ? current.anchorId : null;

  let selectionChanged = false;
  for (const id of current.selected) {
    if (!present.has(id)) {
      selectionChanged = true;
      break;
    }
  }

  if (!selectionChanged && nextAnchorId === current.anchorId) {
    return current;
  }

  const nextSelected = new Set<string>();
  for (const id of current.selected) {
    if (present.has(id)) {
      nextSelected.add(id);
    }
  }

  return {
    selected: nextSelected,
    anchorId: nextAnchorId,
  };
}
