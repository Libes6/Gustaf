import { McpServerId, ProjectId, ServerSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { listAgentTools } from "./resolveAgentTools.ts";

const projectId = ProjectId.make("project-a");
const settings = Schema.decodeSync(ServerSettings)({
  mcpServers: {
    github: {
      name: "GitHub",
      enabled: true,
      transport: {
        type: "http",
        url: "https://user:pw@mcp.example.test/mcp?token=abc",
        headers: { Authorization: "Bearer secret" },
      },
    },
    local: {
      enabled: false,
      transport: { type: "stdio", command: "npx", args: ["-y", "srv"], env: { KEY: "secret" } },
    },
  },
  projectSettingsOverrides: { [projectId]: { mcpServers: { local: { enabled: true } } } },
});

describe("listAgentTools", () => {
  it("layers settings, the project's switch and the thread's, and shows no secrets", () => {
    const listed = listAgentTools({
      settings,
      projectId,
      toolOverrides: { mcpServers: { github: false } },
      localDenied: false,
    });
    expect(listed.mcpServers).toEqual([
      {
        id: McpServerId.make("github"),
        name: "GitHub",
        summary: "https://mcp.example.test/mcp",
        settingsEnabled: true,
        enabled: false,
      },
      {
        id: McpServerId.make("local"),
        name: "local",
        summary: "npx -y srv",
        settingsEnabled: true,
        enabled: true,
      },
    ]);
    expect(JSON.stringify(listed)).not.toMatch(/secret|abc|pw/);
  });

  it("keeps stdio servers off when the managed policy forbids them", () => {
    const listed = listAgentTools({
      settings,
      projectId,
      toolOverrides: { mcpServers: { local: true } },
      localDenied: true,
    });
    expect(listed.mcpServers.find((server) => server.id === "local")).toMatchObject({
      settingsEnabled: false,
      enabled: false,
    });
  });
});
