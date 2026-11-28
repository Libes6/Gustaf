import { describe, expect, it } from "vite-plus/test";
import { McpServerId, ProviderDriverKind, type McpServerConfig } from "@t3tools/contracts";
import {
  mcpCodeModePatch,
  mcpEnabledPatch,
  mcpServerAddress,
  mcpServerAgents,
  mcpServerCodeModeLabel,
} from "./mcp-settings";

describe("mobile MCP settings", () => {
  it("patches only the selected entry without dropping redacted credentials", () => {
    const server: McpServerConfig = {
      enabled: false,
      transport: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "" } },
    };
    expect(mcpEnabledPatch(McpServerId.make("tools"), server, true)).toEqual({
      mcpServers: { tools: { ...server, enabled: true } },
    });
    expect(mcpEnabledPatch(McpServerId.make("tools"), { ...server, enabled: true }, false)).toEqual(
      {
        mcpServers: { tools: server },
      },
    );
    expect(server.enabled).toBe(false);
  });

  it("hides credentials and query parameters in HTTP addresses", () => {
    expect(
      mcpServerAddress({
        enabled: true,
        transport: {
          type: "http",
          url: "https://user:password@example.com/mcp?token=secret#secret",
          headers: {},
        },
      }),
    ).toBe("https://example.com/mcp");
  });

  it("formats agent availability for MCP servers", () => {
    const base: McpServerConfig = {
      enabled: true,
      transport: { type: "stdio", command: "npx", args: [], env: {}, cwd: "thread" },
    };
    expect(mcpServerAgents(base)).toBe("All agents");
    expect(mcpServerAgents({ ...base, providers: [] })).toBe("No agents");
    expect(
      mcpServerAgents({
        ...base,
        providers: [ProviderDriverKind.make("codex"), ProviderDriverKind.make("claudeAgent")],
      }),
    ).toBe("Only Codex, Claude");
  });

  it("toggles codeMode for HTTP servers and ignores stdio servers", () => {
    const github: McpServerConfig = {
      enabled: true,
      transport: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: {} },
    };
    const linear: McpServerConfig = {
      enabled: true,
      transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: {} },
    };
    const local: McpServerConfig = {
      enabled: true,
      transport: { type: "stdio", command: "node", args: ["server.js"], env: {}, cwd: "thread" },
    };
    expect(mcpCodeModePatch(McpServerId.make("github"), github, true)).toEqual({
      mcpServers: { github: { ...github, codeMode: true } },
    });
    expect(
      mcpCodeModePatch(McpServerId.make("github"), { ...github, codeMode: true }, false),
    ).toEqual({
      mcpServers: { github },
    });
    expect(mcpCodeModePatch(McpServerId.make("linear"), linear, true)).toEqual({
      mcpServers: { linear: { ...linear, codeMode: true } },
    });
    expect(mcpCodeModePatch(McpServerId.make("local"), local, true)).toEqual({
      mcpServers: { local },
    });
    expect(mcpServerCodeModeLabel({ ...github, codeMode: true })).toBe("Code Mode");
    expect(mcpServerCodeModeLabel(github)).toBeNull();
  });
});
