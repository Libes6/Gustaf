import {
  NavigationContext,
  type NavigationProp,
  type ParamListBase,
} from "@react-navigation/native";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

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

import { useClearStaleExtraOnFocus } from "./useClearStaleExtraOnFocus";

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

function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const navigation = createNavigation();
  const extraEdited = { current: false };
  let clears = 0;
  function Probe() {
    useClearStaleExtraOnFocus(extraEdited, () => {
      extraEdited.current = false;
      clears += 1;
    });
    return null;
  }
  return {
    render() {
      act(() =>
        root.render(
          <NavigationContext.Provider value={navigation.value}>
            <Probe />
          </NavigationContext.Provider>,
        ),
      );
    },
    get clears() {
      return clears;
    },
    focus: navigation.focus,
    extraEdited,
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("clears loaded extras on focus after an edit, not on rerender while focused", () => {
  using screen = setup();
  screen.render();
  expect(screen.clears).toBe(0);
  screen.extraEdited.current = true;
  screen.render();
  expect(screen.clears).toBe(0);
  screen.focus(false);
  screen.focus(true);
  expect(screen.clears).toBe(1);
});
