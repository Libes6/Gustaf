import { GUSTAF_APP_BASE_NAME } from "@t3tools/shared/gustafService";
import { expect, it } from "vite-plus/test";

import { MCP_HTTP_SERVER_NAME } from "./McpHttpServer.ts";

it("advertises Gustaf on the HTTP MCP transport", () => {
  expect(MCP_HTTP_SERVER_NAME).toBe(GUSTAF_APP_BASE_NAME);
  expect(MCP_HTTP_SERVER_NAME).not.toBe("T3 Code");
});
