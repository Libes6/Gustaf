import { describe, expect, it } from "vite-plus/test";

import { canShareWithGuest } from "./guestShareAvailability";

describe("mobile guest sharing availability", () => {
  it("requires permission, the beta and a server with guest link support, and respects the Connect policy", () => {
    const connect = { capabilities: { guestLinks: true } };
    const enabled = { settings: { guestSharingEnabled: true }, environment: connect };
    expect(canShareWithGuest(true, enabled)).toBe(true);
    expect(canShareWithGuest(false, enabled)).toBe(false);
    expect(canShareWithGuest(true, undefined)).toBe(false);
    expect(
      canShareWithGuest(true, { settings: { guestSharingEnabled: false }, environment: connect }),
    ).toBe(false);
    expect(canShareWithGuest(true, { ...enabled, environment: { capabilities: {} } })).toBe(false);
    expect(
      canShareWithGuest(true, {
        ...enabled,
        managedPolicy: {
          organization: "Example",
          lockedSettings: [],
          limits: { connect: false },
        },
      }),
    ).toBe(false);
    expect(
      canShareWithGuest(true, {
        ...enabled,
        managedPolicy: { organization: "Example", lockedSettings: [] },
      }),
    ).toBe(true);
  });
});
