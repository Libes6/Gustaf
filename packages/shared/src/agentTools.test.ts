import { McpServerId, type ThreadToolOverrides } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  effectiveDisabledSkills,
  effectiveMcpServerEnabled,
  effectiveSkillEnabled,
  isSkillDisabled,
  normalizeThreadToolOverrides,
  threadToolOverridesEqual,
  threadToolSwitchesLocked,
  withMcpServerSwitch,
  withSkillSwitch,
} from "./agentTools.ts";

describe("thread tool overrides", () => {
  it("treats empty switches as no overrides", () => {
    expect(normalizeThreadToolOverrides({ mcpServers: {}, skills: {} })).toBeUndefined();
    expect(normalizeThreadToolOverrides({ skills: { review: false } })).toEqual({
      skills: { review: false },
    });
    expect(threadToolOverridesEqual(undefined, {})).toBe(true);
    expect(
      threadToolOverridesEqual({ mcpServers: { a: true } }, { mcpServers: { a: false } }),
    ).toBe(false);
  });

  it("lets a thread switch a server either way and leaves other servers to settings", () => {
    expect(effectiveMcpServerEnabled(false, "a", { mcpServers: { a: true } })).toBe(true);
    expect(effectiveMcpServerEnabled(true, "a", { mcpServers: { a: false } })).toBe(false);
    expect(effectiveMcpServerEnabled(true, "b", { mcpServers: { a: false } })).toBe(true);
  });

  it("layers environment, project and thread skill switches case-insensitively", () => {
    const disabled = effectiveDisabledSkills({
      environment: ["Review", "deploy"],
      project: { review: false, lint: true },
      thread: { skills: { Deploy: true, docs: false } },
    });
    expect(disabled).toEqual(["lint", "docs"]);
    expect(isSkillDisabled("LINT", disabled)).toBe(true);
    expect(isSkillDisabled("review", disabled)).toBe(false);
  });
});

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

describe("skill switches", () => {
  const review = { name: "review", settingsEnabled: true };
  const off = { name: "lint", settingsEnabled: false };

  it("reads the thread's switch over settings, ignoring case", () => {
    expect(effectiveSkillEnabled(review, undefined)).toBe(true);
    expect(effectiveSkillEnabled(review, { skills: { Review: false } })).toBe(false);
    expect(effectiveSkillEnabled(off, { skills: { lint: true } })).toBe(true);
  });

  it("stores only a difference from settings and keeps the servers", () => {
    const current = { mcpServers: { github: false }, skills: { lint: true } };
    expect(withSkillSwitch({ current, skill: review, enabled: false })).toEqual({
      mcpServers: { github: false },
      skills: { lint: true, review: false },
    });
    expect(withSkillSwitch({ current, skill: off, enabled: false })).toEqual({
      mcpServers: { github: false },
    });
    expect(
      withSkillSwitch({ current: { skills: { Review: false } }, skill: review, enabled: true }),
    ).toEqual({});
  });
});
