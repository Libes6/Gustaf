import { useLiveRefresh } from "./useLiveRefresh";

/** Matches the server's managed-tunnel readiness poll cadence. */
export const CLOUD_LINK_REACHABILITY_POLL_MS = 30_000;

/**
 * Poll cloud link state while a managed tunnel is active so reachability tracks the server's
 * 30 s readiness checks. Visibility- and interaction-aware; disabled when the tunnel is off.
 */
export function useCloudLinkReachabilityRefresh(input: {
  readonly refresh: () => void;
  readonly enabled: boolean;
  readonly key: string;
}): void {
  useLiveRefresh(() => input.refresh(), {
    key: input.key,
    enabled: input.enabled,
    intervalMs: CLOUD_LINK_REACHABILITY_POLL_MS,
  });
}
