import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  classifyCodeModeCallError,
  createCodeModeOutcomeTracker,
  sanitizeCodeModeMessage,
} from "./outcomes.ts";
import {
  type CodeModeDiscoverResult,
  type CodeModeExecuteResult,
  CodeModeToolkit,
} from "./tools.ts";

export interface CodeModeDiscoverRequest {
  readonly query?: string | undefined;
  readonly server?: string | undefined;
  readonly limit?: number | undefined;
}

export interface CodeModeBrokerCallResult {
  readonly value?: unknown;
  readonly result?: unknown;
  readonly truncated?: boolean | undefined;
  readonly truncationMessage?: string | undefined;
  readonly message?: string | undefined;
}

export type CodeModeBrokerReasonedError = {
  readonly reason: string;
  readonly message: string;
  readonly status?: number;
};

export type CodeModeBrokerServiceError = globalThis.Error | CodeModeBrokerReasonedError;

export interface CodeModeBrokerPort {
  readonly discover: (
    input: CodeModeDiscoverRequest,
  ) => Effect.Effect<
    CodeModeDiscoverResult,
    CodeModeBrokerServiceError,
    McpInvocationContext.McpInvocationContext
  >;
  readonly call: (input: {
    readonly toolId: string;
    readonly args?: unknown;
    readonly signal?: AbortSignal | undefined;
  }) => Effect.Effect<
    unknown,
    CodeModeBrokerServiceError,
    McpInvocationContext.McpInvocationContext
  >;
}

export type CodeModeExecuteFn = (input: {
  readonly code: string;
  readonly call: (toolId: string, args?: unknown) => Promise<unknown>;
  readonly signal?: AbortSignal | undefined;
}) => Promise<unknown>;

function isStructuredBrokerEnvelope(value: unknown): value is CodeModeBrokerCallResult {
  if (!Predicate.isObject(value)) return false;
  return typeof value.truncated === "boolean" && ("value" in value || "result" in value);
}

function unwrapBrokerCallResult(raw: unknown): {
  readonly scriptValue: unknown;
  readonly truncated: boolean;
  readonly message?: string | undefined;
} {
  if (isStructuredBrokerEnvelope(raw)) {
    const scriptValue = "value" in raw ? raw.value : raw.result;
    const message =
      typeof raw.truncationMessage === "string"
        ? raw.truncationMessage
        : typeof raw.message === "string"
          ? raw.message
          : undefined;
    return { scriptValue, truncated: raw.truncated === true, message };
  }
  const truncated = Predicate.isObject(raw) && raw.truncated === true;
  return { scriptValue: raw, truncated };
}

function classifyScriptError(error: unknown): { readonly code: string; readonly message: string } {
  const record = Predicate.isObject(error) ? (error as Readonly<Record<string, unknown>>) : null;
  const rawCode =
    (record &&
      (typeof record.code === "string" && record.code.trim().length > 0
        ? record.code.trim()
        : typeof record.reason === "string" && record.reason.trim().length > 0
          ? record.reason.trim()
          : typeof record._tag === "string" && record._tag.trim().length > 0
            ? record._tag.trim()
            : undefined)) ??
    (error instanceof Error && error.name ? error.name : "execution_failed");
  const rawMessage =
    (record && typeof record.message === "string" && record.message.trim().length > 0
      ? record.message
      : undefined) ?? (error instanceof Error && error.message ? error.message : String(error));
  return {
    code: sanitizeCodeModeMessage(rawCode).slice(0, 80),
    message: sanitizeCodeModeMessage(rawMessage || "Code Mode execution failed."),
  };
}

const isOrchestratorMcpFailure = Schema.is(OrchestratorMcpFailure);

const orchestratorCodeFromClassified = (
  status: ReturnType<typeof classifyCodeModeCallError>["status"],
): OrchestratorMcpFailure["code"] =>
  status === "denied" ? "capability_denied" : "orchestration_error";

function toFailure(toolName: string, error: unknown): OrchestratorMcpFailure {
  if (isOrchestratorMcpFailure(error)) return error;
  const classified = classifyCodeModeCallError(error);
  return new OrchestratorMcpFailure({
    code: orchestratorCodeFromClassified(classified.status),
    message: `${toolName} failed (${classified.code}): ${classified.message}`,
  });
}

export function makeCodeModeHandlers(deps: {
  readonly broker: CodeModeBrokerPort;
  readonly executeCode: CodeModeExecuteFn;
}): McpToolAccess.Handlers<typeof CodeModeToolkit.tools> {
  return {
    mcp_discover: McpToolAccess.readsAsCaller((input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        yield* McpInvocationContext.requireThreadScope(scope, "mcp_discover");
        return yield* deps.broker
          .discover({
            ...(input.query === undefined ? {} : { query: input.query }),
            ...(input.server === undefined ? {} : { server: input.server }),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
            Effect.mapError((error) => toFailure("mcp_discover", error)),
          );
      }),
    ),
    mcp_execute: McpToolAccess.readsAsCaller(({ code }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        yield* McpInvocationContext.requireThreadScope(scope, "mcp_execute");
        const services = yield* Effect.context<never>();
        const tracker = createCodeModeOutcomeTracker();

        return yield* Effect.callback<CodeModeExecuteResult, OrchestratorMcpFailure>((resume) => {
          const controller = new AbortController();

          const hostCall = async (toolId: string, args?: unknown): Promise<unknown> => {
            if (controller.signal.aborted) {
              const abortedError = Object.assign(new Error("Code Mode execution was cancelled."), {
                code: "aborted",
              });
              tracker.record({
                toolId,
                status: "failed",
                code: "aborted",
                message: "Code Mode execution was cancelled.",
              });
              throw abortedError;
            }
            const exit = await Effect.runPromiseExitWith(services)(
              deps.broker
                .call({
                  toolId,
                  ...(args === undefined ? {} : { args }),
                  signal: controller.signal,
                })
                .pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, scope)),
              { signal: controller.signal },
            );
            if (Exit.isSuccess(exit)) {
              const unwrapped = unwrapBrokerCallResult(exit.value);
              if (unwrapped.truncated) {
                tracker.record({
                  toolId,
                  status: "truncated",
                  code: "response_truncated",
                  truncated: true,
                  message: unwrapped.message ?? "Tool response was truncated.",
                });
              } else {
                tracker.record({ toolId, status: "ok" });
              }
              return unwrapped.scriptValue;
            }
            const failure = Cause.squash(exit.cause);
            const classified = classifyCodeModeCallError(failure);
            tracker.record({
              toolId,
              status: classified.status,
              code: classified.code,
              message: classified.message,
              ...(classified.truncated ? { truncated: true } : {}),
            });
            const scriptError = Object.assign(
              new Error(`${classified.code}: ${classified.message}`),
              {
                code: classified.code,
                status: classified.status,
              },
            );
            throw scriptError;
          };

          void deps
            .executeCode({
              code,
              call: hostCall,
              signal: controller.signal,
            })
            .then(
              (result) => {
                const { operations, summary } = tracker.snapshot();
                resume(
                  Effect.succeed({
                    ok: true,
                    ...(result === undefined ? {} : { result }),
                    operations,
                    summary,
                  }),
                );
              },
              (error) => {
                if (controller.signal.aborted) return;
                const { operations, summary } = tracker.snapshot();
                resume(
                  Effect.succeed({
                    ok: false,
                    error: classifyScriptError(error),
                    operations,
                    summary,
                  }),
                );
              },
            );

          return Effect.sync(() => {
            controller.abort();
          });
        });
      }),
    ),
  };
}
