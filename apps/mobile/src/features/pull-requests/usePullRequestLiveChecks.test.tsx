import {
  NavigationContext,
  type NavigationProp,
  type ParamListBase,
} from "@react-navigation/native";
import type { PullRequestDetail } from "@t3tools/contracts";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  connected: true,
  checksSupported: true,
  checks: {
    data: { state: "open" as const, checks: [], observedAt: 1 },
    isSuccess: true,
    refresh: vi.fn<() => void>(),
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
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () =>
    mocks.checksSupported ? { environment: { capabilities: { pullRequestChecks: true } } } : null,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => mocks.checks,
}));
vi.mock("../../state/pull-requests", () => ({
  composerPullRequests: { checks: () => "checks-atom" },
}));
vi.mock("./usePullRequestConnected", () => ({
  usePullRequestConnected: () => mocks.connected,
}));
vi.mock("./usePullRequestDiff", () => ({
  pullRequestTarget: (params: unknown) => params,
}));

import { usePullRequestLiveChecks } from "./usePullRequestLiveChecks";

const openDetail = {
  state: "open",
  checks: [],
} as unknown as PullRequestDetail;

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
  mocks.connected = true;
  mocks.checksSupported = true;
  mocks.checks = {
    data: { state: "open", checks: [], observedAt: 1 },
    isSuccess: true,
    refresh: vi.fn(),
  };
  const root = createRoot(document.createElement("div"));
  const navigation = createNavigation();
  const params = {
    environmentId: "environment",
    projectId: "project",
    repository: "repo",
    number: 1,
  };
  let refreshIdentity: (() => void) | undefined;
  let renderPasses = 0;
  function Probe({ detail }: { detail: PullRequestDetail | null }) {
    renderPasses += 1;
    usePullRequestLiveChecks(params, detail);
    useLayoutEffect(() => {
      refreshIdentity = mocks.checks.refresh;
    });
    return null;
  }
  return {
    render(detail: PullRequestDetail | null = openDetail) {
      act(() =>
        root.render(
          <NavigationContext.Provider value={navigation.value}>
            <Probe detail={detail} />
          </NavigationContext.Provider>,
        ),
      );
    },
    focus: navigation.focus,
    get refreshIdentity() {
      return refreshIdentity;
    },
    get renderPasses() {
      return renderPasses;
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("keeps polling across unrelated rerenders and uses a stable refresh reference", () => {
  vi.useFakeTimers();
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  using screen = setup();
  screen.render();
  const refresh = mocks.checks.refresh;
  expect(refresh).toHaveBeenCalledTimes(0);
  expect(screen.refreshIdentity).toBe(refresh);

  act(() => vi.advanceTimersByTime(45_000));
  expect(refresh).toHaveBeenCalledTimes(1);

  const passesBefore = screen.renderPasses;
  mocks.checks = {
    ...mocks.checks,
    isSuccess: true,
    data: { state: "open", checks: [], observedAt: 2 },
  };
  screen.render();
  expect(screen.renderPasses).toBeGreaterThan(passesBefore);
  expect(screen.refreshIdentity).toBe(refresh);
  act(() => vi.advanceTimersByTime(45_000));
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("stops polling on blur and restarts on focus with cleanup", () => {
  vi.useFakeTimers();
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  using screen = setup();
  screen.render();
  const refresh = mocks.checks.refresh;
  act(() => vi.advanceTimersByTime(45_000));
  expect(refresh).toHaveBeenCalledTimes(1);

  screen.focus(false);
  act(() => vi.advanceTimersByTime(90_000));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);

  screen.focus(true);
  act(() => vi.advanceTimersByTime(45_000));
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("clears polling on unmount", () => {
  vi.useFakeTimers();
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  {
    using screen = setup();
    screen.render();
    act(() => vi.advanceTimersByTime(45_000));
    expect(mocks.checks.refresh).toHaveBeenCalledTimes(1);
  }
  act(() => vi.advanceTimersByTime(90_000));
  expect(mocks.checks.refresh).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
