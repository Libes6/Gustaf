import { McpServerId, ProjectId, ProviderInstanceId, ServerSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { listAgentTools } from "./resolveAgentTools.ts";

const projectId = ProjectId.make("project-a");
const decodeSettings = Schema.decodeSync(ServerSettings);
const settings = decodeSettings({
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

  it("lists skills once across instances, with the project's and the thread's switches", () => {
    const claude = ProviderInstanceId.make("claudeAgent");
    const work = ProviderInstanceId.make("claude-work");
    const withSkills = decodeSettings({
      disabledSkills: ["lint"],
      projectSettingsOverrides: { [projectId]: { disabledSkills: { review: true, lint: false } } },
    });
    const listed = listAgentTools({
      settings: withSkills,
      projectId,
      toolOverrides: { skills: { deploy: false, review: true } },
      localDenied: false,
      skillSources: [
        {
          instanceId: claude,
          skills: [
            { name: "deploy", description: "Ship it", enabled: true },
            { name: "review", enabled: true },
            { name: "lint", enabled: true },
            { name: "broken", enabled: false },
          ],
        },
        { instanceId: work, skills: [{ name: "Deploy", enabled: true }] },
      ],
    });
    expect(listed.skills).toEqual([
      {
        name: "deploy",
        description: "Ship it",
        providers: [claude, work],
        settingsEnabled: true,
        enabled: false,
      },
      { name: "lint", providers: [claude], settingsEnabled: true, enabled: true },
      { name: "review", providers: [claude], settingsEnabled: false, enabled: true },
    ]);
  });
});
