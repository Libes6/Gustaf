import { describe, expect, it } from "vite-plus/test";

import {
  effectiveDisabledSkills,
  effectiveMcpServerEnabled,
  isSkillDisabled,
  normalizeThreadToolOverrides,
  threadToolOverridesEqual,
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
