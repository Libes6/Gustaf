import {
  isProviderSendTurnSupportedImageMimeType,
  MEMORY_MAX_CHARS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type MemorySaveAction,
  type MemoryScope,
  UI_WIDGET_MAX_BYTES,
  UiWidget,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  HTML_RENDER_TOOL_NAME,
  readHtmlRenderReference,
  type HtmlRenderReference,
} from "./htmlRender.ts";
import {
  claudeMcpToolName,
  MCP_APP_OUTPUT_KEY,
  readMcpAppReference,
  type McpAppReference,
} from "./mcpApp.ts";
import { resolveT3McpToolId } from "./t3McpToolPresentation.ts";

export const SEND_TO_USER_TOOL_NAME = "send_to_user";
// 4,000 UTF-16 units stay inside MAX_PARSED_BYTES even as 3-byte characters.
export const SEND_TO_USER_MAX_LENGTH = 4_000;
export const MEMORY_SAVE_TOOL_NAME = "memory_save";
export const UI_RENDER_TOOL_NAME = "ui_render";

export interface MemorySaveReference {
  readonly scope: MemoryScope;
  readonly projectId: string | null;
  readonly action: MemorySaveAction;
  readonly entry: string;
  readonly previousContent: string;
  readonly previousRevision: number;
  readonly revision: number;
}

const MAX_PARSED_BYTES = 16_384;
const MAX_METADATA_BYTES = 8_192;
const MAX_ID_LENGTH = 256;
const MAX_THREADS = 100;
const MAX_CONTENT_BLOCKS = 32;
const MAX_ENVELOPE_DEPTH = 4;
const MAX_ENVELOPE_NODES = 128;
const encoder = new TextEncoder();
// Antigravity's terminal tool prefixes an `acp-mcp-call` result's stdout with timestamps and exit status.
const TERMINAL_OUTPUT_MARKER = "\nCommand output:\n";

interface ResultReadBudget {
  remainingBytes: number;
  remainingNodes: number;
  exceeded: boolean;
}

interface ResultEnvelope {
  data?: Record<PropertyKey, unknown>;
  failed: boolean;
}

interface CompactToolOutput {
  isError?: true;
  threadId?: string;
  messageId?: string;
  taskId?: string;
  scheduledTaskId?: string;
  status?: "rolled_back";
  htmlRender?: HtmlRenderReference;
  [MCP_APP_OUTPUT_KEY]?: McpAppReference;
  thread?: { threadId: string };
  threads?: Array<{ threadId?: string; status?: "rolled_back" }>;
  linkedCount?: number;
  unlinkedCount?: number;
  sentMessage?: string;
  uiWidget?: UiWidget;
}

const decodeUiWidget = Schema.decodeUnknownOption(UiWidget);

function readResult(value: unknown, budget: ResultReadBudget, depth = 0): ResultEnvelope {
  if (depth > MAX_ENVELOPE_DEPTH || budget.remainingNodes-- <= 0) {
    budget.exceeded = true;
    return { failed: false };
  }
  if (typeof value === "string") {
    if (value.length > budget.remainingBytes) {
      budget.exceeded = true;
      return { failed: false };
    }
    const bytes = encoder.encode(value).byteLength;
    if (bytes > budget.remainingBytes) {
      budget.exceeded = true;
      return { failed: false };
    }
    budget.remainingBytes -= bytes;
    try {
      return readResult(JSON.parse(value), budget, depth + 1);
    } catch {
      return { failed: false };
    }
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_CONTENT_BLOCKS) {
      budget.exceeded = true;
      return { failed: false };
    }
    let data: ResultEnvelope["data"];
    let failed = false;
    for (const block of value) {
      const text = Predicate.isObject(block) ? block.text : undefined;
      const result = readResult(
        Predicate.isObject(text) ? (text.text ?? text) : text,
        budget,
        depth + 1,
      );
      data ??= result.data;
      failed ||= result.failed;
      if (budget.exceeded) break;
    }
    return { ...(data === undefined ? {} : { data }), failed };
  }
  if (!Predicate.isObject(value)) return { failed: false };
  const failed =
    value.isError === true ||
    value.is_error === true ||
    value._tag === "OrchestratorMcpFailure" ||
    value.error != null;
  const terminal = typeof value.output === "string" ? value.output : "";
  const marker = terminal.indexOf(TERMINAL_OUTPUT_MARKER);
  const content =
    value.structuredContent ??
    value.content ??
    (marker === -1 ? undefined : terminal.slice(marker + TERMINAL_OUTPUT_MARKER.length));
  if (content !== undefined) {
    const nested = readResult(content, budget, depth + 1);
    return { ...nested, failed: failed || nested.failed };
  }
  return { data: value, failed };
}

function boundedId(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_ID_LENGTH || value.trim() === "") {
    return undefined;
  }
  return Array.from(value).join("");
}

export function compactDynamicToolOutput(value: unknown): CompactToolOutput | undefined {
  const budget: ResultReadBudget = {
    remainingBytes: MAX_PARSED_BYTES,
    remainingNodes: MAX_ENVELOPE_NODES,
    exceeded: false,
  };
  const result = readResult(value, budget);
  const output: CompactToolOutput = result.failed ? { isError: true } : {};
  const data = budget.exceeded ? undefined : result.data;
  if (data !== undefined) {
    for (const key of ["threadId", "messageId", "taskId", "scheduledTaskId"] as const) {
      const id = boundedId(data[key]);
      if (id !== undefined) output[key] = id;
    }
    if (data.status === "rolled_back") output.status = "rolled_back";
    for (const key of ["linkedCount", "unlinkedCount"] as const) {
      const count = data[key];
      if (typeof count === "number" && Number.isSafeInteger(count)) output[key] = count;
    }
    if (
      typeof data.sentMessage === "string" &&
      data.sentMessage.trim() !== "" &&
      data.sentMessage.length <= SEND_TO_USER_MAX_LENGTH
    ) {
      output.sentMessage = data.sentMessage;
    }
    const uiWidget = Option.getOrUndefined(decodeUiWidget(data.uiWidget));
    if (
      uiWidget !== undefined &&
      encoder.encode(JSON.stringify(uiWidget)).byteLength <= UI_WIDGET_MAX_BYTES
    ) {
      output.uiWidget = uiWidget;
    }
    const htmlRender = readHtmlRenderReference(data.htmlRender);
    if (htmlRender !== undefined) output.htmlRender = htmlRender;
    const mcpApp = readMcpAppReference(data[MCP_APP_OUTPUT_KEY]);
    if (mcpApp !== undefined) output[MCP_APP_OUTPUT_KEY] = mcpApp;
    const nestedThreadId = Predicate.isObject(data.thread)
      ? boundedId(data.thread.threadId)
      : undefined;
    if (nestedThreadId !== undefined) output.thread = { threadId: nestedThreadId };

    if (Array.isArray(data.threads)) {
      let complete = data.threads.length <= MAX_THREADS;
      const threads: NonNullable<CompactToolOutput["threads"]> = [];
      if (complete) {
        for (const entry of data.threads) {
          if (!Predicate.isObject(entry)) {
            complete = false;
            break;
          }
          const threadId = boundedId(entry.threadId);
          const rolledBack = entry.status === "rolled_back";
          if (threadId === undefined && !rolledBack) {
            complete = false;
            break;
          }
          threads.push({
            ...(threadId === undefined ? {} : { threadId }),
            ...(rolledBack ? { status: "rolled_back" as const } : {}),
          });
        }
      }
      if (complete) output.threads = threads;
      else {
        // Partial batches or top-level ids make the summary parser report a false creation count.
        delete output.threadId;
        delete output.status;
      }
    }
  }
  const oversized = () => encoder.encode(JSON.stringify(output)).byteLength > MAX_METADATA_BYTES;
  if (oversized()) {
    delete output.threads;
    delete output.threadId;
    delete output.status;
  }
  const app = output[MCP_APP_OUTPUT_KEY];
  if (app?.csp !== undefined && oversized()) {
    const { csp: _csp, ...rest } = app;
    output[MCP_APP_OUTPUT_KEY] = rest;
  }
  if (oversized()) delete output[MCP_APP_OUTPUT_KEY];
  return Object.keys(output).length === 0 ? undefined : output;
}

// OpenCode 2 Code Mode reports a script's nested T3 tool calls as one item with the script's result.
const OPENCODE_CODE_MODE_TOOL_NAME = "execute";

export function htmlRenderFromToolItem(item: {
  readonly toolName: string | null | undefined;
  readonly output?: unknown;
}): HtmlRenderReference | undefined {
  if (
    item.toolName !== OPENCODE_CODE_MODE_TOOL_NAME &&
    resolveT3McpToolId(item.toolName) !== HTML_RENDER_TOOL_NAME
  ) {
    return undefined;
  }
  const output = compactDynamicToolOutput(item.output);
  return output?.isError ? undefined : output?.htmlRender;
}

/** The text `send_to_user` showed the user, which clients render as the agent's own words. */
export function sentMessageFromToolItem(item: {
  readonly toolName: string | null | undefined;
  readonly output?: unknown;
}): string | undefined {
  if (
    item.toolName !== OPENCODE_CODE_MODE_TOOL_NAME &&
    resolveT3McpToolId(item.toolName) !== SEND_TO_USER_TOOL_NAME
  ) {
    return undefined;
  }
  const output = compactDynamicToolOutput(item.output);
  return output?.isError ? undefined : output?.sentMessage;
}

function readMemorySaveRecord(raw: unknown): MemorySaveReference | undefined {
  if (!Predicate.isObject(raw)) return undefined;
  const candidate = Predicate.isObject(raw.memorySave) ? raw.memorySave : raw;
  const scope = candidate.scope;
  const action = candidate.action;
  if (
    (scope !== "global" && scope !== "project") ||
    (action !== "append" && action !== "replace")
  ) {
    return undefined;
  }
  const projectId =
    candidate.projectId === null || candidate.projectId === undefined
      ? null
      : typeof candidate.projectId === "string" && candidate.projectId.trim() !== ""
        ? candidate.projectId
        : undefined;
  if (projectId === undefined) return undefined;
  if (
    typeof candidate.entry !== "string" ||
    candidate.entry.length > MEMORY_MAX_CHARS ||
    typeof candidate.previousContent !== "string" ||
    candidate.previousContent.length > MEMORY_MAX_CHARS ||
    typeof candidate.revision !== "number" ||
    !Number.isSafeInteger(candidate.revision) ||
    candidate.revision < 0
  ) {
    return undefined;
  }
  const previousRevision =
    typeof candidate.previousRevision === "number" &&
    Number.isSafeInteger(candidate.previousRevision) &&
    candidate.previousRevision >= 0
      ? candidate.previousRevision
      : Math.max(0, candidate.revision - 1);
  return {
    scope,
    projectId,
    action,
    entry: candidate.entry,
    previousContent: candidate.previousContent,
    previousRevision,
    revision: candidate.revision,
  };
}

/** Structured result of `memory_save` for rendering an Undo/Edit card in the chat timeline. */
export function memorySaveFromToolItem(item: {
  readonly toolName: string | null | undefined;
  readonly output?: unknown;
}): MemorySaveReference | undefined {
  if (
    item.toolName !== OPENCODE_CODE_MODE_TOOL_NAME &&
    resolveT3McpToolId(item.toolName) !== MEMORY_SAVE_TOOL_NAME
  ) {
    return undefined;
  }
  const budget: ResultReadBudget = {
    remainingBytes: 48_000,
    remainingNodes: MAX_ENVELOPE_NODES,
    exceeded: false,
  };
  const result = readResult(item.output, budget);
  if (result.failed || budget.exceeded) return undefined;
  return readMemorySaveRecord(result.data);
}

/** The cards and tables `ui_render` showed the user. */
export function uiWidgetFromToolItem(item: {
  readonly toolName: string | null | undefined;
  readonly output?: unknown;
}): UiWidget | undefined {
  if (resolveT3McpToolId(item.toolName) !== UI_RENDER_TOOL_NAME) return undefined;
  const output = compactDynamicToolOutput(item.output);
  return output?.isError ? undefined : output?.uiWidget;
}

/** The thread-owned file `preview_recording_stop` stored for the agent. */
export function previewRecordingIdFromToolItem(item: {
  readonly toolName: string | null | undefined;
  readonly output?: unknown;
}): string | undefined {
  if (resolveT3McpToolId(item.toolName) !== "preview_recording_stop") return undefined;
  const budget: ResultReadBudget = {
    remainingBytes: MAX_PARSED_BYTES,
    remainingNodes: MAX_ENVELOPE_NODES,
    exceeded: false,
  };
  const result = readResult(item.output, budget);
  return result.failed || budget.exceeded ? undefined : boundedId(result.data?.id);
}

const MAX_CODE_MODE_OUTCOMES = 16;
const MAX_CODE_MODE_MESSAGE_LENGTH = 200;
const CODE_MODE_STATUSES = new Set(["ok", "denied", "truncated", "failed"]);

interface CompactCodeModeOutcome {
  readonly toolId: string;
  readonly status: "ok" | "denied" | "truncated" | "failed";
  readonly code?: string;
  readonly message?: string;
  readonly truncated?: boolean;
}

interface CompactCodeModeSummary {
  readonly totalCalls: number;
  readonly succeeded: number;
  readonly denied: number;
  readonly truncated: number;
  readonly failed: number;
  readonly outcomesTruncated: boolean;
}

function compactCodeModeExecuteOutput(value: unknown):
  | {
      readonly ok?: boolean;
      readonly summary?: CompactCodeModeSummary;
      readonly operations?: ReadonlyArray<CompactCodeModeOutcome>;
    }
  | undefined {
  const budget: ResultReadBudget = {
    remainingBytes: MAX_PARSED_BYTES,
    remainingNodes: MAX_ENVELOPE_NODES,
    exceeded: false,
  };
  const parsed = readResult(value, budget);
  if (budget.exceeded || parsed.data === undefined) return undefined;
  const data = parsed.data;
  const summaryRaw = Predicate.isObject(data.summary) ? data.summary : undefined;
  const summary: CompactCodeModeSummary | undefined =
    summaryRaw !== undefined &&
    typeof summaryRaw.totalCalls === "number" &&
    Number.isSafeInteger(summaryRaw.totalCalls) &&
    typeof summaryRaw.succeeded === "number" &&
    Number.isSafeInteger(summaryRaw.succeeded) &&
    typeof summaryRaw.denied === "number" &&
    Number.isSafeInteger(summaryRaw.denied) &&
    typeof summaryRaw.truncated === "number" &&
    Number.isSafeInteger(summaryRaw.truncated) &&
    typeof summaryRaw.failed === "number" &&
    Number.isSafeInteger(summaryRaw.failed) &&
    typeof summaryRaw.outcomesTruncated === "boolean"
      ? {
          totalCalls: summaryRaw.totalCalls,
          succeeded: summaryRaw.succeeded,
          denied: summaryRaw.denied,
          truncated: summaryRaw.truncated,
          failed: summaryRaw.failed,
          outcomesTruncated: summaryRaw.outcomesTruncated,
        }
      : undefined;
  const operations: Array<CompactCodeModeOutcome> = [];
  if (Array.isArray(data.operations)) {
    for (const entry of data.operations) {
      if (operations.length >= MAX_CODE_MODE_OUTCOMES) break;
      if (!Predicate.isObject(entry)) continue;
      const toolId = boundedId(entry.toolId);
      const status =
        typeof entry.status === "string" && CODE_MODE_STATUSES.has(entry.status)
          ? (entry.status as CompactCodeModeOutcome["status"])
          : undefined;
      if (toolId === undefined || status === undefined || status === "ok") continue;
      const code = boundedId(entry.code);
      const rawMessage =
        typeof entry.message === "string"
          ? entry.message.replace(/\s+/g, " ").trim().slice(0, MAX_CODE_MODE_MESSAGE_LENGTH)
          : undefined;
      const truncated = typeof entry.truncated === "boolean" ? entry.truncated : undefined;
      operations.push({
        toolId,
        status,
        ...(code === undefined ? {} : { code }),
        ...(rawMessage ? { message: rawMessage } : {}),
        ...(truncated === undefined ? {} : { truncated }),
      });
    }
  }
  const result = {
    ...(typeof data.ok === "boolean" ? { ok: data.ok } : {}),
    ...(summary === undefined ? {} : { summary }),
    ...(operations.length > 0 ? { operations } : {}),
  };
  if (Object.keys(result).length === 0) return undefined;
  if (encoder.encode(JSON.stringify(result)).byteLength > MAX_METADATA_BYTES) {
    return summary === undefined ? undefined : { summary };
  }
  return result;
}

/**
 * Compact structured result a T3 MCP tool carries on its turn item.
 * Preserves every metadata field clients, summaries, and attachment retention read.
 */
export function compactT3McpToolOutput(
  toolName: string | null | undefined,
  value: unknown,
): Record<string, unknown> | undefined {
  const resolved = resolveT3McpToolId(toolName);
  if (resolved === null) return undefined;
  const compact = compactDynamicToolOutput(value);
  if (resolved === "preview_recording_stop" && !compact?.isError) {
    const recordingId = previewRecordingIdFromToolItem({ toolName: resolved, output: value });
    if (recordingId !== undefined) {
      return { ...compact, id: recordingId };
    }
  }
  if (resolved === MEMORY_SAVE_TOOL_NAME && !compact?.isError) {
    const memorySave = memorySaveFromToolItem({ toolName: resolved, output: value });
    if (memorySave !== undefined) {
      return { ...compact, memorySave };
    }
  }
  if (resolved === "mcp_execute") {
    const codeMode = compactCodeModeExecuteOutput(value);
    if (codeMode !== undefined) {
      return { ...compact, ...codeMode };
    }
  }
  return compact === undefined ? undefined : { ...compact };
}

/** Accept app references only when server and tool match the item, so tools cannot impersonate another app source. */
export function mcpAppFromToolItem(item: {
  readonly toolName: string | null | undefined;
  readonly output?: unknown;
}): McpAppReference | undefined {
  const app = compactDynamicToolOutput(item.output)?.[MCP_APP_OUTPUT_KEY];
  return app !== undefined &&
    (item.toolName === `${app.server}.${app.tool}` ||
      item.toolName === claudeMcpToolName(app.server, app.tool))
    ? app
    : undefined;
}

// A superset of every needle below, so most outputs are rejected by this single scan.
const FAILURE_HINT =
  /enoent|no such|no files found|not found|commandnotfound|not recognized|cannot (?:find path|be found)|exit/i;

/** Some providers report completion even when command output describes a failure. */
export function toolOutputIndicatesFailure(text: string): boolean {
  return (
    FAILURE_HINT.test(text) &&
    (/file not found|no files found|enoent|no such file|commandnotfoundexception|command not found|is not recognized as the name of a cmdlet|a parameter cannot be found that matches parameter name/i.test(
      text,
    ) ||
      (/cannot find path/i.test(text) && /because it does not exist/i.test(text)) ||
      (/is not recognized/i.test(text) && /the term '/i.test(text)) ||
      /exit(?:ed)? with exit code\s+[1-9]\d*/i.test(text) ||
      /exit code\s*[:\s]\s*[1-9]\d*\b/i.test(text))
  );
}

/** Whether a command failed. A reported exit code outranks text in its output. */
export function commandIndicatesFailure(command: {
  readonly exitCode?: number | undefined;
  readonly outputIndicatesFailure?: boolean | undefined;
  readonly output?: string | undefined;
}): boolean {
  if (command.exitCode !== undefined) return command.exitCode !== 0;
  return (
    command.outputIndicatesFailure === true ||
    (command.output !== undefined && toolOutputIndicatesFailure(command.output.slice(0, 32_768)))
  );
}

export interface ToolOutputImage {
  readonly mimeType: string;
  readonly data?: string;
}

/** Raster types only, so agent SVG/HTML cannot be served inline. */
export function readToolOutputImage(block: unknown): ToolOutputImage | null {
  if (!Predicate.isObject(block) || block.type !== "image") return null;
  const source = Predicate.isObject(block.source) ? block.source : undefined;
  if (source !== undefined && source.type !== "base64") return null;
  const mimeType = source === undefined ? block.mimeType : source.media_type;
  const data = source === undefined ? block.data : source.data;
  if (typeof mimeType !== "string" || !isProviderSendTurnSupportedImageMimeType(mimeType)) {
    return null;
  }
  const image = { mimeType: mimeType.toLowerCase() };
  return typeof data === "string" ? { ...image, data } : image;
}

function outputBlocks(value: unknown): ReadonlyArray<unknown> {
  if (Array.isArray(value)) return value;
  if (Predicate.isObject(value) && Array.isArray(value.content)) return value.content;
  return [value];
}

export const MAX_TOOL_OUTPUT_IMAGES = 8;

export const MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH =
  Math.ceil(PROVIDER_SEND_TURN_MAX_IMAGE_BYTES / 3) * 4;

export function toolOutputImageBlocks(value: unknown): ReadonlyArray<unknown> {
  const blocks: unknown[] = [];
  for (const block of outputBlocks(value)) {
    if (readToolOutputImage(block) === null) continue;
    blocks.push(block);
    if (blocks.length === MAX_TOOL_OUTPUT_IMAGES) break;
  }
  return blocks;
}

/** Order defines the shared tool-output-image asset index. */
export function toolOutputImages(value: unknown): ReadonlyArray<ToolOutputImage> {
  return toolOutputImageBlocks(value).flatMap((block) => readToolOutputImage(block) ?? []);
}

export function mcpToolResultOutput(result: {
  readonly content?: unknown;
  readonly structuredContent?: unknown;
}): unknown {
  const structuredContent =
    (Array.isArray(result.structuredContent) || Predicate.isObject(result.structuredContent)) &&
    Object.keys(result.structuredContent).length === 0
      ? undefined
      : result.structuredContent;
  if (structuredContent != null && toolOutputImages(result.content).length > 0) {
    return { content: result.content, structuredContent };
  }
  return structuredContent ?? result.content;
}

export function omitToolOutputImageData(value: unknown): unknown {
  const omit = (block: unknown) => {
    const image = readToolOutputImage(block);
    return image?.data === undefined ? block : { type: "image", mimeType: image.mimeType };
  };
  if (Array.isArray(value)) return value.map(omit);
  if (Predicate.isObject(value) && Array.isArray(value.content)) {
    return { ...value, content: value.content.map(omit) };
  }
  return omit(value);
}
