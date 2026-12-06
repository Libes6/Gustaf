import { GuestShareCreateError } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { guestShareCreateErrorMessage } from "./contractLabels.ts";

describe("guestShareCreateErrorMessage", () => {
  it("keeps the server's English for every reason and skips other errors", () => {
    for (const reason of GuestShareCreateError.fields.reason.literals) {
      const error = new GuestShareCreateError({ reason });
      expect(guestShareCreateErrorMessage(error)).toBe(error.message);
    }
    expect(guestShareCreateErrorMessage(new Error("boom"))).toBeUndefined();
  });
});
