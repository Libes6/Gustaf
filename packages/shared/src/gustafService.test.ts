import { expect, it } from "vite-plus/test";
import {
  GUSTAF_LINK_CLIENT_NAME_PREFIX,
  LEGACY_LINK_CLIENT_NAME_PREFIX,
  isLinkClientSessionLabel,
  linkClientSessionLabel,
  stripLinkClientSessionPrefix,
} from "./gustafService.js";

it("labels new linked sessions with Gustaf and still reads legacy T3 Code labels", () => {
  expect(linkClientSessionLabel("Laptop")).toBe("Gustaf · Laptop");
  expect(isLinkClientSessionLabel("Gustaf · Laptop")).toBe(true);
  expect(isLinkClientSessionLabel("T3 Code · Laptop")).toBe(true);
  expect(isLinkClientSessionLabel("Phone")).toBe(false);
  expect(stripLinkClientSessionPrefix("Gustaf · Laptop")).toBe("Laptop");
  expect(stripLinkClientSessionPrefix("T3 Code · Desk")).toBe("Desk");
  expect(stripLinkClientSessionPrefix("Phone")).toBe("Phone");
  expect(GUSTAF_LINK_CLIENT_NAME_PREFIX).toBe("Gustaf · ");
  expect(LEGACY_LINK_CLIENT_NAME_PREFIX).toBe("T3 Code · ");
});
