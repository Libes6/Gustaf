import {
  NavigationContext,
  type NavigationProp,
  type ParamListBase,
} from "@react-navigation/native";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const appStateListeners = vi.hoisted(() => new Set<(state: string) => void>());

vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    },
  },
}));

vi.mock("@react-navigation/native", async () => {
  const { createRequire } = await import("node:module");
  const { realpathSync } = await import("node:fs");
  const require = createRequire(import.meta.url);
  const nativeRequire = createRequire(
    realpathSync(require.resolve("@react-navigation/native/package.json")),
  );
  const { NavigationContext, useFocusEffect }: typeof import("@react-navigation/native") =
    nativeRequire("@react-navigation/core");
  return { NavigationContext, useFocusEffect };
});

import { useScheduledTasksNow } from "./useScheduledTasksNow";

function createNavigation() {
  const listeners = { focus: new Set<() => void>(), blur: new Set<() => void>() };
  let focused = true;
  return {
    value: {
      isFocused: () => focused,
      addListener: (event: keyof typeof listeners, listener: () => void) => {
        listeners[event].add(listener);
        return () => listeners[event].delete(listener);
      },
    } as unknown as NavigationProp<ParamListBase>,
    focus(next: boolean) {
      focused = next;
      act(() => {
        for (const listener of listeners[next ? "focus" : "blur"]) listener();
      });
    },
  };
}

let root: Root;
let intervalCount = 0;
let clearIntervalCount = 0;
let bump = 0;
const navigation = createNavigation();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  intervalCount = 0;
  clearIntervalCount = 0;
  bump = 0;
  appStateListeners.clear();
  vi.spyOn(globalThis, "setInterval").mockImplementation(() => {
    intervalCount += 1;
    return 0 as unknown as ReturnType<typeof setInterval>;
  });
  vi.spyOn(globalThis, "clearInterval").mockImplementation(() => {
    clearIntervalCount += 1;
  });
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

function Probe() {
  useScheduledTasksNow();
  const [, setTick] = useState(0);
  return (
    <button type="button" onClick={() => setTick((tick) => tick + 1)}>
      bump-{bump}
    </button>
  );
}

function renderProbe() {
  act(() =>
    root.render(
      <NavigationContext.Provider value={navigation.value}>
        <Probe />
      </NavigationContext.Provider>,
    ),
  );
}

it("starts the clock on focus but not again on rerender while focused", () => {
  renderProbe();
  expect(intervalCount).toBe(1);
  bump += 1;
  renderProbe();
  expect(intervalCount).toBe(1);
  navigation.focus(false);
  expect(clearIntervalCount).toBe(1);
  navigation.focus(true);
  expect(intervalCount).toBe(2);
});
