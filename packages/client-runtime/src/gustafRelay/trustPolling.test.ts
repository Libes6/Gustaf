import { expect, it, vi } from "vite-plus/test";
import { createTrustPolling } from "./trustPolling.ts";
import type { RelayTrustStatus } from "./relayClient.ts";

it("keeps one pending trust request, ignores obsolete results and stops in the background", async () => {
  vi.useFakeTimers();
  try {
    const first = Promise.withResolvers<RelayTrustStatus>();
    const status: RelayTrustStatus = { self: "phone", canClaim: false, devices: [], grants: {} };
    const trustStatus = vi.fn(async () => status).mockImplementationOnce(() => first.promise);
    const update = vi.fn();
    const polling = createTrustPolling({ trustStatus }, update);
    polling.setActive(true);
    await vi.advanceTimersByTimeAsync(11000);
    expect(trustStatus).toHaveBeenCalledTimes(1);
    const refresh = polling.refresh();
    first.resolve({ ...status, canClaim: true });
    await refresh;
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(status);
    await vi.advanceTimersByTimeAsync(5000);
    expect(trustStatus).toHaveBeenCalledTimes(3);
    polling.setActive(false);
    await vi.advanceTimersByTimeAsync(15000);
    expect(trustStatus).toHaveBeenCalledTimes(3);
    polling.setActive(true);
    polling.setActive(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(trustStatus).toHaveBeenCalledTimes(4);
    expect(update).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
