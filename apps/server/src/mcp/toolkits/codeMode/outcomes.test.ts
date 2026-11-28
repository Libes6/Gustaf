import { describe, expect, it } from "vite-plus/test";

import {
  classifyCodeModeCallError,
  createCodeModeOutcomeTracker,
  MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS,
  sanitizeCodeModeMessage,
} from "./outcomes.ts";

describe("codeMode outcomes", () => {
  it("sanitizes multiline raw logs down to a single bounded line", () => {
    const raw = `\n  HTTP 403 Forbidden: actions:read missing  \nsecond line raw log\n${"x".repeat(500)}`;
    expect(sanitizeCodeModeMessage(raw)).toBe("HTTP 403 Forbidden: actions:read missing");
    const longSingle = "a".repeat(MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS + 50);
    const bounded = sanitizeCodeModeMessage(longSingle);
    expect(bounded.length).toBe(MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS + 1);
    expect(bounded.endsWith("…")).toBe(true);
  });

  it("classifies denied, truncated, and failed errors cleanly", () => {
    expect(
      classifyCodeModeCallError({
        _tag: "McpHttpClientError",
        reason: "forbidden",
        status: 403,
        message: "HTTP 403 Forbidden\nraw body line",
      }),
    ).toEqual({
      status: "denied",
      code: "forbidden",
      message: "HTTP 403 Forbidden",
    });

    expect(
      classifyCodeModeCallError({
        reason: "response-too-large",
        message: "Tool output exceeded limit",
      }),
    ).toEqual({
      status: "truncated",
      code: "response-too-large",
      message: "Tool output exceeded limit",
      truncated: true,
    });

    expect(classifyCodeModeCallError(new Error("Connection reset by peer"))).toEqual({
      status: "failed",
      code: "Error",
      message: "Connection reset by peer",
    });
  });

  it("bounds recorded operations while preserving denied/truncated/failed outcomes over ok calls", () => {
    const tracker = createCodeModeOutcomeTracker(3);
    tracker.record({ toolId: "github:list_workflow_runs", status: "ok" });
    tracker.record({ toolId: "github:list_workflow_jobs", status: "ok" });
    tracker.record({ toolId: "github:pull_request_read", status: "ok" });
    tracker.record({
      toolId: "github:get_job_logs",
      status: "denied",
      code: "forbidden",
      message: "HTTP 403 Forbidden",
    });
    tracker.record({
      toolId: "github:get_check_run",
      status: "truncated",
      code: "response_truncated",
      truncated: true,
      message: "Output truncated",
    });

    const snap = tracker.snapshot();
    expect(snap.summary).toEqual({
      totalCalls: 5,
      succeeded: 3,
      denied: 1,
      truncated: 1,
      failed: 0,
      outcomesTruncated: true,
    });
    expect(snap.operations.map((entry) => [entry.toolId, entry.status])).toEqual([
      ["github:pull_request_read", "ok"],
      ["github:get_job_logs", "denied"],
      ["github:get_check_run", "truncated"],
    ]);
  });
});
