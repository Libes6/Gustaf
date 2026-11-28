import { describe, expect, it, vi } from "vite-plus/test";

import { createQuickJsCodeModeExecutor, executeCodeModeScript } from "./executor.ts";

describe("QuickJS Code Mode executor", () => {
  it("runs an async script, bridges host MCP calls, and returns a compact JSON summary", async () => {
    const call = vi.fn(async (toolId: string, args?: unknown) => {
      if (toolId === "github:list_workflow_runs") {
        return {
          workflow_runs: [
            {
              id: 101,
              name: "CI",
              conclusion: "failure",
              head_branch: (args as { branch: string }).branch,
            },
            {
              id: 102,
              name: "Lint",
              conclusion: "success",
              head_branch: (args as { branch: string }).branch,
            },
          ],
        };
      }
      if (toolId === "github:list_workflow_jobs") {
        return {
          jobs: [
            { id: 501, name: "Test Server 3", conclusion: "failure" },
            { id: 502, name: "Build", conclusion: "success" },
          ],
        };
      }
      throw new Error(`Unexpected tool ${toolId}`);
    });

    const result = await executeCodeModeScript({
      code: `async (call) => {
        const runs = await call("github:list_workflow_runs", { owner: "Libes6", repo: "Gustaf", branch: "main" });
        const failed = runs.workflow_runs.filter((run) => run.conclusion === "failure");
        const jobs = await call("github:list_workflow_jobs", { run_id: failed[0].id });
        return {
          failedRuns: failed.length,
          failedJobs: jobs.jobs.filter((job) => job.conclusion === "failure").map((job) => job.name),
        };
      }`,
      call,
    });

    expect(result).toEqual({
      failedRuns: 1,
      failedJobs: ["Test Server 3"],
    });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("isolates scripts from Node globals like process, require, and fetch", async () => {
    const result = await executeCodeModeScript({
      code: `async () => ({
        hasProcess: typeof process !== "undefined",
        hasRequire: typeof require !== "undefined",
        hasFetch: typeof fetch !== "undefined",
      })`,
      call: async () => undefined,
    });

    expect(result).toEqual({
      hasProcess: false,
      hasRequire: false,
      hasFetch: false,
    });
  });

  it("stops infinite loops using the interrupt timeout", async () => {
    const execute = createQuickJsCodeModeExecutor({ timeoutMs: 80 });
    await expect(
      execute({
        code: `async () => { while (true) {} }`,
        call: async () => undefined,
      }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("enforces max host calls and max result size", async () => {
    const limitedCalls = createQuickJsCodeModeExecutor({ maxCalls: 2 });
    await expect(
      limitedCalls({
        code: `async (call) => {
          await call("github:a", {});
          await call("github:b", {});
          await call("github:c", {});
        }`,
        call: async () => ({ ok: true }),
      }),
    ).rejects.toMatchObject({ code: "call_limit_exceeded" });

    const limitedResult = createQuickJsCodeModeExecutor({ maxResultBytes: 64 });
    await expect(
      limitedResult({
        code: `async () => ({ logs: "x".repeat(200) })`,
        call: async () => undefined,
      }),
    ).rejects.toMatchObject({ code: "result_too_large" });
  });

  it("cleans up unsettled deferred promises when Promise.all rejects early", async () => {
    let resolveSlow: ((value: unknown) => void) | undefined;
    const call = vi.fn(async (toolId: string) => {
      if (toolId === "tracker:fail") {
        throw Object.assign(new Error("MCP server reported a tool error."), { code: "tool-error" });
      }
      return await new Promise((resolve) => {
        resolveSlow = resolve;
      });
    });

    await expect(
      executeCodeModeScript({
        code: `async (call) => {
          return await Promise.all([
            call("tracker:slow", {}),
            call("tracker:fail", {}),
          ]);
        }`,
        call,
      }),
    ).rejects.toMatchObject({
      code: "tool-error",
      message: "MCP server reported a tool error.",
    });

    resolveSlow?.({ late: true });
  });
});
