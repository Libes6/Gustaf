import { relayComputersOfEnvironments } from "@t3tools/client-runtime/gustaf-relay";
import { useEffect, useEffectEvent } from "react";
import { connectPairing } from "../../connection/onboarding";
import { desktopRelay } from "../../relay/desktopRelay";
import { useEnvironments } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";

export function AccountDevicesCoordinator() {
  const { isReady, environments } = useEnvironments();
  const connect = useAtomCommand(connectPairing, { reportFailure: false });
  const sync = useEffectEvent(async (signal: AbortSignal) => {
    if (!desktopRelay || !isReady || document.hidden) return;
    const status = await desktopRelay.trustStatus();
    if (!status.devices.some((device) => device.id === status.self && device.approvedAt)) return;
    const saved = relayComputersOfEnvironments(environments.map((env) => env.entry));
    const grants = Object.entries(status.grants).filter(
      ([id]) => id !== status.self && !saved.has(id),
    );
    if (!grants.length || signal.aborted) return;
    const { computers } = await desktopRelay.computers(signal);
    for (const [id, grant] of grants) {
      if (signal.aborted) return;
      const computer = computers.find((host) => host.deviceId === id && host.online);
      if (!computer) continue;
      try {
        const pairingUrl = await desktopRelay.pairWithComputer(
          computer,
          () => {},
          AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          grant.hostKey,
        );
        if (!signal.aborted) await connect({ pairingUrl }, { signal });
      } catch {
        /* An offline or updating host is retried on the next discovery. */
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Discovers account approvals and brings newly online environments into the connection catalog.
  useEffect(() => {
    if (!desktopRelay) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        await sync(controller.signal);
      } catch {
        /* Signed out or account service unavailable. */
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), 15000);
    };
    void tick();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  return null;
}
