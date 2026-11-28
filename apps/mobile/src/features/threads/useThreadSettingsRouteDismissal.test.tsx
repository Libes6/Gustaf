import {
  NavigationContext,
  type NavigationProp,
  type ParamListBase,
} from "@react-navigation/native";
import { act, useLayoutEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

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

import { useThreadSettingsRouteDismissal } from "./useThreadSettingsRouteDismissal";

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
let dismissals = 0;
let bump = 0;
const navigation = createNavigation();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  dismissals = 0;
  bump = 0;
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
});

function Probe() {
  const presentedRef = useRef(false);
  useThreadSettingsRouteDismissal(presentedRef, () => {
    if (!presentedRef.current) {
      return;
    }
    presentedRef.current = false;
    dismissals += 1;
  });
  useLayoutEffect(() => {
    if (bump === 1) {
      presentedRef.current = true;
    }
  });
  return null;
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

it("dismisses after returning from settings, not on rerender while the route is still open", () => {
  navigation.focus(true);
  renderProbe();
  expect(dismissals).toBe(0);
  bump = 1;
  renderProbe();
  expect(dismissals).toBe(0);
  navigation.focus(false);
  navigation.focus(true);
  expect(dismissals).toBe(1);
});
