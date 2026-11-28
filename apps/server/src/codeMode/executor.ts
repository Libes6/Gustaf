// @effect-diagnostics globalDate:off globalTimers:off -- QuickJS deadlines and host timers run outside the Effect runtime.
import quickJsVariantImport from "@jitl/quickjs-singlefile-cjs-release-sync";
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  type QuickJSSyncVariant,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";

import type { CodeModeExecuteFn } from "../mcp/toolkits/codeMode/handlers.ts";

const DEFAULT_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_STACK_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_HOST_CALLS = 60;
const DEFAULT_MAX_RESULT_BYTES = 64 * 1024;

let modulePromise: Promise<QuickJSWASMModule> | null = null;

const quickJsVariant = quickJsVariantImport as unknown as QuickJSSyncVariant;

function loadQuickJsModule(): Promise<QuickJSWASMModule> {
  modulePromise ??= newQuickJSWASMModuleFromVariant(quickJsVariant).catch((error) => {
    modulePromise = null;
    throw error;
  });
  return modulePromise;
}

function makeCodeModeError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function jsonToQuickJsHandle(vm: QuickJSContext, value: unknown): QuickJSHandle {
  if (value === undefined) return vm.undefined;
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return vm.undefined;
  const jsonGlobal = vm.getProp(vm.global, "JSON");
  const parseFn = vm.getProp(jsonGlobal, "parse");
  const jsonStr = vm.newString(serialized);
  try {
    const parsed = vm.callFunction(parseFn, jsonGlobal, jsonStr);
    if (parsed.error) {
      const err = vm.dump(parsed.error);
      parsed.error.dispose();
      throw makeCodeModeError(
        "serialization_error",
        err instanceof Error ? err.message : String(err),
      );
    }
    return parsed.value;
  } finally {
    jsonStr.dispose();
    parseFn.dispose();
    jsonGlobal.dispose();
  }
}

function makeQuickJsErrorHandle(vm: QuickJSContext, error: unknown): QuickJSHandle {
  const message = error instanceof Error ? error.message : String(error);
  const handle = vm.newError(message);
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    const codeHandle = vm.newString((error as { code: string }).code);
    vm.setProp(handle, "code", codeHandle);
    codeHandle.dispose();
  }
  return handle;
}

function drainPendingJobs(runtime: QuickJSRuntime): void {
  while (true) {
    const result = runtime.executePendingJobs(64);
    if (result.error) {
      result.error.dispose();
      return;
    }
    if (result.value <= 0) return;
  }
}

export interface QuickJsExecutorOptions {
  readonly timeoutMs?: number;
  readonly memoryLimitBytes?: number;
  readonly maxStackBytes?: number;
  readonly maxCalls?: number;
  readonly maxResultBytes?: number;
}

export function createQuickJsCodeModeExecutor(
  options: QuickJsExecutorOptions = {},
): CodeModeExecuteFn {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const memoryLimitBytes = options.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT_BYTES;
  const maxStackBytes = options.maxStackBytes ?? DEFAULT_MAX_STACK_BYTES;
  const maxCalls = options.maxCalls ?? DEFAULT_MAX_HOST_CALLS;
  const maxResultBytes = options.maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES;

  return async ({ code, call: hostCall, signal }) => {
    if (signal?.aborted) {
      throw makeCodeModeError("aborted", "Code Mode execution was cancelled.");
    }

    const QuickJS = await loadQuickJsModule();
    if (signal?.aborted) {
      throw makeCodeModeError("aborted", "Code Mode execution was cancelled.");
    }

    const runtime = QuickJS.newRuntime();
    runtime.setMemoryLimit(memoryLimitBytes);
    runtime.setMaxStackSize(maxStackBytes);

    const deadline = Date.now() + timeoutMs;
    let timedOut = false;
    let disposed = false;
    let callCount = 0;

    runtime.setInterruptHandler(() => {
      if (signal?.aborted) return true;
      if (Date.now() > deadline) {
        timedOut = true;
        return true;
      }
      return false;
    });

    const vm = runtime.newContext();
    const disposables: Array<QuickJSHandle> = [];
    const deferreds = new Set<QuickJSDeferredPromise>();

    try {
      return await new Promise<unknown>((resolve, reject) => {
        let settled = false;
        const finishResolve = (value: unknown) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        const finishReject = (error: unknown) => {
          if (settled) return;
          settled = true;
          reject(error);
        };

        const timer = setTimeout(() => {
          timedOut = true;
          finishReject(
            makeCodeModeError("timeout", `Code Mode script timed out after ${timeoutMs}ms.`),
          );
        }, timeoutMs);

        const onAbort = () => {
          finishReject(makeCodeModeError("aborted", "Code Mode execution was cancelled."));
        };
        signal?.addEventListener("abort", onAbort, { once: true });

        const cleanupTimers = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        };

        const doneFn = vm.newFunction("__gustafDone", (payloadHandle) => {
          cleanupTimers();
          if (vm.typeof(payloadHandle) === "undefined") {
            finishResolve(undefined);
            return;
          }
          if (vm.typeof(payloadHandle) !== "string") {
            finishReject(
              makeCodeModeError("invalid_result", "Code Mode script returned a non-JSON value."),
            );
            return;
          }
          const rawJson = vm.getString(payloadHandle);
          if (Buffer.byteLength(rawJson, "utf8") > maxResultBytes) {
            finishReject(
              makeCodeModeError(
                "result_too_large",
                `Code Mode script result exceeded ${maxResultBytes} bytes. Return a compact summary instead of raw logs.`,
              ),
            );
            return;
          }
          try {
            finishResolve(JSON.parse(rawJson));
          } catch {
            finishReject(
              makeCodeModeError("invalid_result", "Code Mode script returned invalid JSON."),
            );
          }
        });
        disposables.push(doneFn);
        vm.setProp(vm.global, "__gustafDone", doneFn);

        const failFn = vm.newFunction("__gustafFail", (nameHandle, messageHandle, codeHandle) => {
          cleanupTimers();
          if (signal?.aborted) {
            finishReject(makeCodeModeError("aborted", "Code Mode execution was cancelled."));
            return;
          }
          if (timedOut) {
            finishReject(
              makeCodeModeError("timeout", `Code Mode script timed out after ${timeoutMs}ms.`),
            );
            return;
          }
          const name = vm.typeof(nameHandle) === "string" ? vm.getString(nameHandle) : "Error";
          const message =
            vm.typeof(messageHandle) === "string"
              ? vm.getString(messageHandle)
              : "Code Mode script failed.";
          const errorCode =
            vm.typeof(codeHandle) === "string" && vm.getString(codeHandle).length > 0
              ? vm.getString(codeHandle)
              : name === "SyntaxError" || name === "TypeError" || name === "ReferenceError"
                ? name
                : "script_error";
          finishReject(makeCodeModeError(errorCode, message));
        });
        disposables.push(failFn);
        vm.setProp(vm.global, "__gustafFail", failFn);

        const callBridge = vm.newFunction("__gustafCall", (toolIdHandle, argsHandle) => {
          const deferred = vm.newPromise();
          deferreds.add(deferred);
          if (settled || disposed || signal?.aborted) {
            const errHandle = makeQuickJsErrorHandle(
              vm,
              makeCodeModeError("aborted", "Code Mode execution was cancelled."),
            );
            deferred.reject(errHandle);
            errHandle.dispose();
            return deferred.handle;
          }
          if (vm.typeof(toolIdHandle) !== "string") {
            const errHandle = makeQuickJsErrorHandle(
              vm,
              makeCodeModeError("invalid_input", "call(toolId, args) requires a string toolId."),
            );
            deferred.reject(errHandle);
            errHandle.dispose();
            return deferred.handle;
          }
          callCount += 1;
          if (callCount > maxCalls) {
            const errHandle = makeQuickJsErrorHandle(
              vm,
              makeCodeModeError(
                "call_limit_exceeded",
                `Code Mode script exceeded the limit of ${maxCalls} tool calls.`,
              ),
            );
            deferred.reject(errHandle);
            errHandle.dispose();
            return deferred.handle;
          }
          const toolId = vm.getString(toolIdHandle);
          const args =
            argsHandle !== undefined && vm.typeof(argsHandle) !== "undefined"
              ? vm.dump(argsHandle)
              : undefined;

          void hostCall(toolId, args).then(
            (value) => {
              if (settled || disposed) return;
              try {
                const valueHandle = jsonToQuickJsHandle(vm, value);
                deferred.resolve(valueHandle);
                valueHandle.dispose();
                drainPendingJobs(runtime);
              } catch (error) {
                const errHandle = makeQuickJsErrorHandle(vm, error);
                deferred.reject(errHandle);
                errHandle.dispose();
                drainPendingJobs(runtime);
              }
            },
            (error) => {
              if (settled || disposed) return;
              const errHandle = makeQuickJsErrorHandle(vm, error);
              deferred.reject(errHandle);
              errHandle.dispose();
              drainPendingJobs(runtime);
            },
          );

          return deferred.handle;
        });
        disposables.push(callBridge);
        vm.setProp(vm.global, "__gustafCall", callBridge);

        const wrappedSource = `(async () => {
  const __fn = (${code});
  if (typeof __fn !== "function") {
    throw new TypeError("Code Mode script must evaluate to a function receiving (call).");
  }
  const __out = await __fn(__gustafCall);
  if (__out === undefined) return undefined;
  return JSON.stringify(__out);
})().then(
  (value) => __gustafDone(value),
  (err) => __gustafFail(
    err && typeof err === "object" && typeof err.name === "string" ? err.name : "Error",
    err && typeof err === "object" && typeof err.message === "string" ? err.message : String(err),
    err && typeof err === "object" && typeof err.code === "string" ? err.code : ""
  )
);`;

        const evaluated = vm.evalCode(wrappedSource, "code-mode.js");
        if (evaluated.error) {
          cleanupTimers();
          const dumped = vm.dump(evaluated.error);
          evaluated.error.dispose();
          if (signal?.aborted) {
            finishReject(makeCodeModeError("aborted", "Code Mode execution was cancelled."));
            return;
          }
          if (timedOut) {
            finishReject(
              makeCodeModeError("timeout", `Code Mode script timed out after ${timeoutMs}ms.`),
            );
            return;
          }
          const message =
            typeof dumped === "object" &&
            dumped !== null &&
            "message" in dumped &&
            typeof (dumped as { message?: unknown }).message === "string"
              ? (dumped as { message: string }).message
              : String(dumped);
          const name =
            typeof dumped === "object" &&
            dumped !== null &&
            "name" in dumped &&
            typeof (dumped as { name?: unknown }).name === "string"
              ? (dumped as { name: string }).name
              : "SyntaxError";
          finishReject(makeCodeModeError(name, message));
          return;
        }
        evaluated.value.dispose();
        drainPendingJobs(runtime);
      });
    } finally {
      disposed = true;
      for (const deferred of deferreds) {
        if (deferred.alive) {
          deferred.dispose();
        }
      }
      deferreds.clear();
      for (const handle of disposables) {
        handle.dispose();
      }
      vm.dispose();
      runtime.dispose();
    }
  };
}

export const executeCodeModeScript: CodeModeExecuteFn = createQuickJsCodeModeExecutor();
