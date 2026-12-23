// @effect-diagnostics globalTimers:off -- Visibility callbacks in React own this timer outside Effect.
import type { GustafRelayClient, RelayTrustStatus } from "./relayClient.ts";

export function createTrustPolling(
  client: Pick<GustafRelayClient, "trustStatus">,
  update: (status: RelayTrustStatus | null) => void,
) {
  let active = false;
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<RelayTrustStatus> | undefined;
  const poll = () => void refresh().catch(() => {});

  async function refresh() {
    const current = ++version;
    clearTimeout(timer);
    // An approval invalidates the old read. Wait for it to finish before re-reading.
    if (pending) await pending.catch(() => {});
    if (!active || current !== version) return;
    try {
      pending = client.trustStatus();
      const status = await pending;
      if (current === version) update(status);
    } catch (cause) {
      if (current !== version) return;
      update(null);
      throw cause;
    } finally {
      pending = undefined;
      if (current === version) timer = setTimeout(poll, 5000);
    }
  }
  function setActive(value: boolean) {
    if (active === value) return;
    active = value;
    if (active) poll();
    else {
      version++;
      clearTimeout(timer);
    }
  }
  return { refresh, setActive };
}
