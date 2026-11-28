import * as Predicate from "effect/Predicate";

import type {
  CodeModeExecuteSummary,
  CodeModeOperationOutcome,
  CodeModeOperationStatus,
} from "./tools.ts";

const MAX_CODE_MODE_RECORDED_OPERATIONS = 32;
export const MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS = 240;

const DENIED_CODES = new Set([
  "denied",
  "forbidden",
  "unauthorized",
  "needs-auth",
  "needs_auth",
  "not-allowed",
  "not_allowed",
  "disallowed",
  "disabled",
  "disabled-tool",
  "disabled_tool",
  "tool-disabled",
  "tool_disabled",
  "read-only",
  "read_only",
  "write-denied",
  "write_denied",
  "not-read-only",
  "not_read_only",
  "scope-denied",
  "scope_denied",
  "code-mode-disabled",
  "code_mode_disabled",
  "outside-client",
  "outside_client",
  "permission-denied",
  "permission_denied",
  "http-401",
  "http-403",
]);

const TRUNCATED_CODES = new Set([
  "truncated",
  "response-too-large",
  "response_too_large",
  "output-too-large",
  "output_too_large",
  "payload-too-large",
  "payload_too_large",
]);

/** Collapses whitespace and bounds text so operation outcomes never carry raw logs. */
export function sanitizeCodeModeMessage(raw: string): string {
  const firstLine = raw
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  const compact = (firstLine ?? raw).replace(/\s+/gu, " ").trim();
  if (compact.length <= MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS) return compact;
  const last = compact.charCodeAt(MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS - 1);
  const cut =
    last >= 0xd800 && last <= 0xdbff
      ? MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS - 1
      : MAX_CODE_MODE_OUTCOME_MESSAGE_CHARS;
  return `${compact.slice(0, cut)}…`;
}

function readStringField(
  record: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function classifyCodeModeCallError(error: unknown): {
  readonly status: Exclude<CodeModeOperationStatus, "ok">;
  readonly code: string;
  readonly message: string;
  readonly truncated?: boolean;
} {
  const record = Predicate.isObject(error) ? (error as Readonly<Record<string, unknown>>) : null;
  const rawCode =
    (record &&
      (readStringField(record, "reason") ??
        readStringField(record, "code") ??
        readStringField(record, "_tag"))) ??
    (error instanceof Error && error.name ? error.name : "call_failed");
  const normalizedCode = rawCode.toLowerCase();
  const rawMessage =
    (record && readStringField(record, "message")) ??
    (error instanceof Error && error.message ? error.message : String(error));
  const message = sanitizeCodeModeMessage(rawMessage || "Tool call failed.");
  const httpStatus =
    record && typeof record.status === "number"
      ? record.status
      : record && typeof record.httpStatus === "number"
        ? record.httpStatus
        : undefined;
  const explicitTruncated = record?.truncated === true;

  if (
    explicitTruncated ||
    TRUNCATED_CODES.has(normalizedCode) ||
    /truncat|too large|size limit/iu.test(normalizedCode)
  ) {
    return { status: "truncated", code: rawCode, message, truncated: true };
  }
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    DENIED_CODES.has(normalizedCode) ||
    /denied|forbidden|unauthoriz|allowlist|disabled|read.?only|needs.?auth/iu.test(
      normalizedCode,
    ) ||
    /\b(?:401|403|forbidden|not allowed|permission denied|access denied)\b/iu.test(message)
  ) {
    return { status: "denied", code: rawCode, message };
  }
  return { status: "failed", code: rawCode, message };
}

export interface CodeModeOutcomeTracker {
  readonly record: (outcome: CodeModeOperationOutcome) => void;
  readonly snapshot: () => {
    readonly operations: ReadonlyArray<CodeModeOperationOutcome>;
    readonly summary: CodeModeExecuteSummary;
  };
}

/**
 * Records bounded per-run operation outcomes independently of what a Code Mode script returns
 * or catches. Evicts older `"ok"` entries before dropping denied/truncated/failed entries.
 */
export function createCodeModeOutcomeTracker(
  maxOperations = MAX_CODE_MODE_RECORDED_OPERATIONS,
): CodeModeOutcomeTracker {
  const operations: Array<CodeModeOperationOutcome> = [];
  let totalCalls = 0;
  let succeeded = 0;
  let denied = 0;
  let truncated = 0;
  let failed = 0;
  let outcomesTruncated = false;

  return {
    record: (input) => {
      totalCalls += 1;
      switch (input.status) {
        case "ok":
          succeeded += 1;
          break;
        case "denied":
          denied += 1;
          break;
        case "truncated":
          truncated += 1;
          break;
        case "failed":
          failed += 1;
          break;
      }
      const entry: CodeModeOperationOutcome = {
        toolId: sanitizeCodeModeMessage(input.toolId).slice(0, 160),
        status: input.status,
        ...(input.code === undefined
          ? {}
          : { code: sanitizeCodeModeMessage(input.code).slice(0, 80) }),
        ...(input.message === undefined ? {} : { message: sanitizeCodeModeMessage(input.message) }),
        ...(input.truncated === undefined ? {} : { truncated: input.truncated }),
      };

      if (operations.length < maxOperations) {
        operations.push(entry);
        return;
      }
      outcomesTruncated = true;
      if (entry.status !== "ok") {
        const okIndex = operations.findIndex((existing) => existing.status === "ok");
        if (okIndex !== -1) {
          operations.splice(okIndex, 1);
          operations.push(entry);
        }
      }
    },
    snapshot: () => ({
      operations: [...operations],
      summary: {
        totalCalls,
        succeeded,
        denied,
        truncated,
        failed,
        outcomesTruncated,
      },
    }),
  };
}
