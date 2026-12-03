import type { ThreadToolOverrides } from "@t3tools/contracts";
import { McpServerId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { threadToolSwitchesLocked, withMcpServerSwitch } from "./ThreadDetailsTools.logic";

const github = { id: McpServerId.make("github"), settingsEnabled: true };
const linear = { id: McpServerId.make("linear"), settingsEnabled: false };

describe("withMcpServerSwitch", () => {
  it("records a switch that differs from settings", () => {
    expect(withMcpServerSwitch({ current: undefined, server: github, enabled: false })).toEqual({
      mcpServers: { github: false },
    });
    expect(withMcpServerSwitch({ current: undefined, server: linear, enabled: true })).toEqual({
      mcpServers: { linear: true },
    });
  });

  it("drops a switch that matches settings, and clears an emptied map", () => {
    const current: ThreadToolOverrides = { mcpServers: { github: false, linear: true } };
    expect(withMcpServerSwitch({ current, server: github, enabled: true })).toEqual({
      mcpServers: { linear: true },
    });
    expect(
      withMcpServerSwitch({
        current: { mcpServers: { github: false } },
        server: github,
        enabled: true,
      }),
    ).toEqual({});
  });

  it("keeps skills and servers it was not asked about", () => {
    const current: ThreadToolOverrides = {
      mcpServers: { retired: true },
      skills: { review: false },
    };
    expect(withMcpServerSwitch({ current, server: github, enabled: false })).toEqual({
      mcpServers: { retired: true, github: false },
      skills: { review: false },
    });
    expect(
      withMcpServerSwitch({
        current: { skills: { review: false } },
        server: github,
        enabled: true,
      }),
    ).toEqual({ skills: { review: false } });
  });
});

describe("threadToolSwitchesLocked", () => {
  it("locks while a run is unfinished or a request waits", () => {
    expect(threadToolSwitchesLocked({ status: "running", pendingRuntimeRequest: null })).toBe(true);
    expect(threadToolSwitchesLocked({ status: "waiting", pendingRuntimeRequest: null })).toBe(true);
    expect(threadToolSwitchesLocked({ status: "queued", pendingRuntimeRequest: null })).toBe(true);
  });

  it("opens once the thread is settled", () => {
    for (const status of ["idle", "completed", "failed", "cancelled", "interrupted"] as const) {
      expect(threadToolSwitchesLocked({ status, pendingRuntimeRequest: null })).toBe(false);
    }
  });
});
