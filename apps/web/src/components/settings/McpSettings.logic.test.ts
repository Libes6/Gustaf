import { McpServerConfig, McpServerId, ProviderDriverKind } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  currentMcpStatus,
  codexLoadsOwnServers,
  groupMcpTools,
  isHeavyMcpServer,
  mcpServerWeight,
  mcpStatusKey,
  mcpToolFilterUnsupported,
  mcpToolGroupMode,
  nativeDuplicatesForCodeMode,
  recordMcpStatuses,
  setMcpToolsEnabled,
  withCodeMode,
  withDisabledTools,
} from "./McpSettings.logic";

const decodeConfig = Schema.decodeSync(McpServerConfig);
const config = decodeConfig({
  enabled: true,
  transport: { type: "http", url: "https://mcp.example.test/mcp" },
});

describe("MCP server statuses", () => {
  it("shows the answer to a check started after an edit for the edited config", () => {
    const id = McpServerId.make("figma");
    const edited = decodeConfig({
      enabled: true,
      transport: { type: "http", url: "https://mcp.example.test/v2/mcp" },
    });
    const before = { [id]: config };
    const answer = [{ id, status: "connected" as const, tools: [] }];

    // The edit's save resolves before settings re-render, so the check carries the edited configs.
    const checked = recordMcpStatuses(new Map(), { ...before, [id]: edited }, answer);
    expect(currentMcpStatus(checked, id, edited)?.status).toBe("connected");
    // Filed under the pre-edit configs, the row would wait on "Checking…" for good.
    expect(currentMcpStatus(recordMcpStatuses(new Map(), before, answer), id, edited)).toBe(
      undefined,
    );
  });
});

describe("MCP tool switches", () => {
  it("groups tools by readOnlyHint, and a tool without the hint writes", () => {
    expect(
      groupMcpTools([
        { name: "get_file", readOnly: true },
        { name: "delete_file", readOnly: false },
        { name: "render" },
      ]),
    ).toEqual({ reads: ["get_file"], writes: ["delete_file", "render"] });
  });

  it("derives a group's mode and switches the group without touching other tools", () => {
    const writes = ["delete_file", "render"];
    expect(mcpToolGroupMode(writes, [])).toBe("all");
    expect(mcpToolGroupMode(writes, ["render"])).toBe("custom");
    expect(mcpToolGroupMode(writes, ["render", "delete_file", "gone"])).toBe("none");

    // `gone` is a tool the server does not list right now; its switch survives.
    expect(setMcpToolsEnabled(["gone", "render"], writes, false)).toEqual([
      "gone",
      "delete_file",
      "render",
    ]);
    expect(setMcpToolsEnabled(["gone", "render"], writes, true)).toEqual(["gone"]);
    expect(setMcpToolsEnabled([], ["render"], false)).toEqual(["render"]);
  });

  it("stores only switched-off tools and drops the field when none are", () => {
    const off = withDisabledTools(config, ["render"]);
    expect(off.disabledTools).toEqual(["render"]);
    expect("disabledTools" in withDisabledTools(off, [])).toBe(false);
    // Switching tools never asks for a new status check.
    expect(mcpStatusKey(off)).toBe(mcpStatusKey(config));
  });

  it("names the agents that would still get every tool", () => {
    const [codex, claude, cursor] = ["codex", "claudeAgent", "cursor"].map((driver) =>
      ProviderDriverKind.make(driver),
    );
    expect(mcpToolFilterUnsupported(undefined, [codex!, claude!, cursor!])).toEqual([cursor]);
    expect(mcpToolFilterUnsupported([codex!], [codex!, cursor!])).toEqual([]);
  });
});

describe("MCP server weight", () => {
  it("flags only servers above ten thousand tokens", () => {
    expect(isHeavyMcpServer({})).toBe(false);
    expect(isHeavyMcpServer({ approxTokens: 10_000 })).toBe(false);
    expect(isHeavyMcpServer({ approxTokens: 10_001 })).toBe(true);
  });
});

describe("MCP server weight with switched-off tools", () => {
  const status = {
    approxTokens: 100,
    tools: [
      { name: "render", approxTokens: 60 },
      { name: "delete_file", approxTokens: 40 },
    ],
  };

  it("leaves out switched-off tools and keeps the total for agents that cannot", () => {
    expect(mcpServerWeight(status, config)).toEqual({ tokens: 100 });
    const off = withDisabledTools(config, ["delete_file"]);
    expect(mcpServerWeight(status, off)).toEqual({ tokens: 60 });
  });

  it("shows the total while a status has no per-tool sizes", () => {
    const off = withDisabledTools(config, ["delete_file"]);
    expect(mcpServerWeight({ approxTokens: 100, tools: [{ name: "delete_file" }] }, off)).toEqual({
      tokens: 100,
    });
    expect(mcpServerWeight({ tools: status.tools }, off)).toBeUndefined();
  });
});

describe("Codex's own MCP servers", () => {
  it("is mentioned only where Codex is installed", () => {
    expect(codexLoadsOwnServers([ProviderDriverKind.make("claudeAgent")])).toBe(false);
    expect(
      codexLoadsOwnServers([
        ProviderDriverKind.make("claudeAgent"),
        ProviderDriverKind.make("codex"),
      ]),
    ).toBe(true);
  });
});

describe("MCP Code Mode helpers", () => {
  const github = decodeConfig({
    enabled: true,
    transport: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
  });

  const stdio = decodeConfig({
    enabled: true,
    transport: { type: "stdio", command: "node", args: ["server.js"], env: {} },
  });

  it("toggles codeMode for HTTP servers and ignores stdio servers without triggering status rechecks", () => {
    const enabled = withCodeMode(github, true);
    expect(enabled.codeMode).toBe(true);
    expect("codeMode" in withCodeMode(enabled, false)).toBe(false);
    expect(mcpStatusKey(enabled)).toBe(mcpStatusKey(github));
    expect(mcpServerWeight({ approxTokens: 15_000, tools: [] }, enabled)).toBeUndefined();
    expect(withCodeMode(config, true).codeMode).toBe(true);
    expect("codeMode" in withCodeMode(stdio, true)).toBe(false);
  });

  it("detects enabled native duplicates pointing at the same GitHub HTTP endpoint", () => {
    const enabled = withCodeMode(github, true);
    const native = [
      {
        source: "codex" as const,
        name: "github-cli",
        sourcePath: "/home/u/.codex/config.toml",
        suggestedId: "github-cli",
        enabledInSource: true,
        transport: {
          type: "http" as const,
          url: "https://api.githubcopilot.com/mcp",
          headerKeys: [],
        },
        alreadyInGustaf: true,
      },
      {
        source: "claude" as const,
        name: "github",
        sourcePath: "/home/u/.claude.json",
        suggestedId: "github",
        enabledInSource: false,
        transport: {
          type: "http" as const,
          url: "https://api.githubcopilot.com/mcp/",
          headerKeys: [],
        },
        alreadyInGustaf: true,
      },
    ];
    expect(nativeDuplicatesForCodeMode(enabled, native).map((entry) => entry.source)).toEqual([
      "codex",
    ]);
    expect(nativeDuplicatesForCodeMode(github, native)).toEqual([]);
  });
});
