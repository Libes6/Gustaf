import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useActiveBrowserRecordingTabIds } from "./browserRecording";
import { useBrowserSurfaceStore } from "./browserSurfaceStore";

export const PREVIEW_HIBERNATE_AFTER_MS = 10 * 60_000;
const CHECK_INTERVAL_MS = 60_000;

export interface HibernationCandidate {
  readonly runtimeTabId: string;
  /** Picture-in-picture and agent-driven tabs stay loaded. */
  readonly pinned: boolean;
}

interface HibernationState {
  readonly lastActiveAt: ReadonlyMap<string, number>;
  readonly hibernated: ReadonlySet<string>;
}

export function advanceHibernation(input: {
  readonly candidates: readonly HibernationCandidate[];
  readonly activeIds: ReadonlySet<string>;
  readonly previous: HibernationState;
  readonly now: number;
  readonly afterMs?: number;
}): HibernationState {
  const afterMs = input.afterMs ?? PREVIEW_HIBERNATE_AFTER_MS;
  const lastActiveAt = new Map<string, number>();
  const hibernated = new Set<string>();
  for (const { runtimeTabId, pinned } of input.candidates) {
    if (pinned || input.activeIds.has(runtimeTabId)) {
      lastActiveAt.set(runtimeTabId, input.now);
      continue;
    }
    const lastActive = input.previous.lastActiveAt.get(runtimeTabId) ?? input.now;
    lastActiveAt.set(runtimeTabId, lastActive);
    if (input.now - lastActive >= afterMs) hibernated.add(runtimeTabId);
  }
  return { lastActiveAt, hibernated };
}

const EMPTY_STATE: HibernationState = { lastActiveAt: new Map(), hibernated: new Set() };

const sameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  left.size === right.size && [...left].every((id) => right.has(id));

/**
 * Tab ids whose webview should be unmounted: shown nowhere for a while and not pinned.
 * Unmounting closes the guest process; remounting reloads the tab's last URL.
 */
export function useHibernatedTabIds(
  candidates: readonly HibernationCandidate[],
): ReadonlySet<string> {
  const visibleIds = useBrowserSurfaceStore(
    useShallow((state) =>
      Object.entries(state.byTabId)
        .filter(([, presentation]) => presentation.visible)
        .map(([tabId]) => tabId)
        .toSorted(),
    ),
  );
  const busyIds = useBrowserSurfaceStore(
    useShallow((state) => Object.keys(state.activityByTabId).toSorted()),
  );
  const recordingIds = useActiveBrowserRecordingTabIds();
  const stateRef = useRef(EMPTY_STATE);
  const [hibernated, setHibernated] = useState<ReadonlySet<string>>(EMPTY_STATE.hibernated);

  const activeIds = new Set([...visibleIds, ...busyIds, ...recordingIds]);
  const activeKey = JSON.stringify([...activeIds].toSorted());
  const candidatesKey = JSON.stringify(candidates);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the idle clock is wall time, which render cannot observe
  useEffect(() => {
    const tick = () => {
      stateRef.current = advanceHibernation({
        candidates: JSON.parse(candidatesKey) as HibernationCandidate[],
        activeIds: new Set(JSON.parse(activeKey) as string[]),
        previous: stateRef.current,
        now: Date.now(),
      });
      const next = stateRef.current.hibernated;
      setHibernated((current) => (sameSet(current, next) ? current : next));
    };
    tick();
    const interval = window.setInterval(tick, CHECK_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [activeKey, candidatesKey]);

  // A tab that just became active wakes in this render, not at the next tick.
  return hibernated.size === 0 || [...hibernated].every((id) => !activeIds.has(id))
    ? hibernated
    : new Set([...hibernated].filter((id) => !activeIds.has(id)));
}
