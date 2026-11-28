import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../test/render";
import {
  CLOUD_LINK_REACHABILITY_POLL_MS,
  useCloudLinkReachabilityRefresh,
} from "./useCloudLinkReachabilityRefresh";

function Probe(props: {
  readonly refresh: () => void;
  readonly enabled: boolean;
  readonly viewKey: string;
}) {
  useCloudLinkReachabilityRefresh({
    refresh: props.refresh,
    enabled: props.enabled,
    key: props.viewKey,
  });
  return null;
}

describe("useCloudLinkReachabilityRefresh", () => {
  it("does not poll while the managed tunnel is inactive", async () => {
    const refresh = vi.fn();
    using _timers = fakeTimers({ now: 1_000_000 });
    await using screen = await render(
      <Probe refresh={refresh} enabled={false} viewKey="cloud-link-reachability:inactive" />,
      { router: false },
    );

    await act(() => vi.advanceTimersByTime(CLOUD_LINK_REACHABILITY_POLL_MS * 3));
    expect(refresh).not.toHaveBeenCalled();
    await screen.unmount();
  });

  it("polls on the tunnel cadence while active", async () => {
    const refresh = vi.fn();
    using _timers = fakeTimers({ now: 1_000_000 });
    await using screen = await render(
      <Probe refresh={refresh} enabled viewKey="cloud-link-reachability:active" />,
      { router: false },
    );

    await act(() => vi.advanceTimersByTime(CLOUD_LINK_REACHABILITY_POLL_MS * 2));
    expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(2);
    await screen.unmount();
  });

  it("resumes polling after the tunnel turns back on", async () => {
    const refresh = vi.fn();
    using _timers = fakeTimers({ now: 1_000_000 });
    const probe = (enabled: boolean) => (
      <Probe refresh={refresh} enabled={enabled} viewKey="cloud-link-reachability:resume" />
    );
    await using screen = await render(probe(false), { router: false });

    await act(() => vi.advanceTimersByTime(CLOUD_LINK_REACHABILITY_POLL_MS));
    expect(refresh).not.toHaveBeenCalled();

    await screen.rerender(probe(true));
    await act(() => vi.advanceTimersByTime(CLOUD_LINK_REACHABILITY_POLL_MS));
    expect(refresh).toHaveBeenCalled();
  });
});
