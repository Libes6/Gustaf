// MCP servers speak foreign JSON-RPC: messages are written as plain JSON and decoded loosely.
// @effect-diagnostics globalJsonInEffect:off
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const MCP_HTTP_PROTOCOL_VERSION = "2025-06-18";
const MCP_HTTP_MAX_LIST_PAGES = 20;
const MCP_HTTP_DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_SSE_EVENTS = 2_000;
const MAX_RPC_MESSAGE_CHARS = 500;

export class McpHttpClientError extends Schema.TaggedError<McpHttpClientError>()(
  "McpHttpClientError",
  {
    reason: Schema.Literals([
      "needs-auth",
      "forbidden",
      "rate-limited",
      "http-error",
      "network-error",
      "invalid-response",
      "rpc-error",
      "response-too-large",
    ]),
    status: Schema.optionalKey(Schema.Int),
    method: Schema.optionalKey(Schema.String),
    rpcCode: Schema.optionalKey(Schema.Number),
    /** Bounded RPC error text from the JSON-RPC envelope (never raw HTTP headers or bodies). */
    rpcMessage: Schema.optionalKey(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "needs-auth":
        return "HTTP 401";
      case "forbidden":
        return "HTTP 403";
      case "rate-limited":
        return "HTTP 429";
      case "http-error":
        return this.status === undefined ? "HTTP error" : `HTTP ${this.status}`;
      case "network-error":
        return "Failed to reach MCP HTTP server.";
      case "invalid-response":
        return this.method === undefined
          ? "The server sent an invalid MCP answer."
          : `The server sent an invalid ${this.method} answer.`;
      case "rpc-error":
        return this.method === undefined
          ? "The MCP server returned a JSON-RPC error."
          : `${this.method}: JSON-RPC error.`;
      case "response-too-large":
        return "The MCP server response exceeded the maximum allowed size.";
    }
  }
}

export const McpHttpToolAnnotationsSchema = Schema.Struct({
  readOnlyHint: Schema.optional(Schema.Boolean),
  destructiveHint: Schema.optional(Schema.Boolean),
  idempotentHint: Schema.optional(Schema.Boolean),
  openWorldHint: Schema.optional(Schema.Boolean),
});

export const McpHttpToolDefinitionSchema = Schema.Struct({
  name: Schema.String,
  title: Schema.optional(Schema.NullOr(Schema.String)),
  description: Schema.optional(Schema.NullOr(Schema.String)),
  inputSchema: Schema.optional(Schema.Unknown),
  annotations: Schema.optional(Schema.NullOr(McpHttpToolAnnotationsSchema)),
});
export type McpHttpToolDefinition = typeof McpHttpToolDefinitionSchema.Type;

export const McpHttpToolsSchema = Schema.Array(McpHttpToolDefinitionSchema);

const JsonRpcResponseSchema = Schema.Struct({
  id: Schema.optional(Schema.Unknown),
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(
    Schema.Struct({
      code: Schema.optional(Schema.Number),
      message: Schema.String,
    }),
  ),
});

const InitializedSchema = Schema.Struct({
  protocolVersion: Schema.optional(Schema.String),
  capabilities: Schema.optional(
    Schema.Struct({
      tools: Schema.optional(Schema.Unknown),
      resources: Schema.optional(Schema.Unknown),
    }),
  ),
});

const ListPageSchema = Schema.Struct({
  tools: Schema.optional(Schema.Array(Schema.Unknown)),
  resources: Schema.optional(Schema.Array(Schema.Unknown)),
  nextCursor: Schema.optional(Schema.NullOr(Schema.String)),
});

const CallToolResultSchema = Schema.Struct({
  content: Schema.optional(Schema.Array(Schema.Unknown)),
  structuredContent: Schema.optional(Schema.Unknown),
  isError: Schema.optional(Schema.Boolean),
});

const decodeJsonRpcText = Schema.decodeUnknownOption(Schema.fromJsonString(JsonRpcResponseSchema));
const decodeInitialized = Schema.decodeUnknownEffect(InitializedSchema);
const decodeListPage = Schema.decodeUnknownEffect(ListPageSchema);
const decodeTools = Schema.decodeUnknownEffect(McpHttpToolsSchema);
const decodeCallToolResult = Schema.decodeUnknownEffect(CallToolResultSchema);

export interface McpHttpCallToolResult {
  readonly content: ReadonlyArray<unknown>;
  readonly structuredContent?: unknown;
  readonly isError: boolean;
}

export interface McpHttpConnection {
  readonly request: (
    method: string,
    params: object,
    options?: {
      readonly maxResponseBytes?: number | undefined;
      readonly sendCancelOnInterrupt?: boolean | undefined;
    },
  ) => Effect.Effect<unknown, McpHttpClientError>;
  readonly notify: (method: string, params?: object) => Effect.Effect<void, McpHttpClientError>;
  readonly initialize: Effect.Effect<typeof InitializedSchema.Type, McpHttpClientError>;
  readonly listTools: Effect.Effect<ReadonlyArray<McpHttpToolDefinition>, McpHttpClientError>;
  readonly listResources: Effect.Effect<ReadonlyArray<unknown>, McpHttpClientError>;
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    options?: { readonly maxResponseBytes?: number | undefined },
  ) => Effect.Effect<McpHttpCallToolResult, McpHttpClientError>;
}

export interface McpHttpConnectOptions {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly clientName?: string | undefined;
  readonly clientVersion?: string | undefined;
  readonly maxResponseBytes?: number | undefined;
}

const readBoundedBytes = Effect.fnUntraced(function* (
  stream: Stream.Stream<Uint8Array, unknown>,
  maxBytes: number,
  method: string,
): Effect.fn.Return<string, McpHttpClientError> {
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  yield* stream.pipe(
    Stream.mapError((cause) => new McpHttpClientError({ reason: "network-error", method, cause })),
    Stream.runForEach((chunk) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        return Effect.fail(new McpHttpClientError({ reason: "response-too-large", method }));
      }
      chunks.push(chunk);
      return Effect.void;
    }),
  );
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
});

const parseSseForId = Effect.fnUntraced(function* (
  stream: Stream.Stream<Uint8Array, unknown>,
  expectedId: number,
  maxBytes: number,
  method: string,
): Effect.fn.Return<typeof JsonRpcResponseSchema.Type | undefined, McpHttpClientError> {
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let lineBuffer = "";
  let eventDataLines: Array<string> = [];
  let eventCount = 0;
  let found: typeof JsonRpcResponseSchema.Type | undefined;
  let failure: McpHttpClientError | undefined;

  const flushEvent = () => {
    if (eventDataLines.length === 0) return;
    const payload = eventDataLines.join("\n").trim();
    eventDataLines = [];
    eventCount += 1;
    if (eventCount > MAX_SSE_EVENTS) {
      failure = new McpHttpClientError({ reason: "response-too-large", method });
      return;
    }
    if (payload.length === 0) return;
    const decoded = decodeJsonRpcText(payload);
    if (Option.isSome(decoded) && decoded.value.id === expectedId) {
      found = decoded.value;
    }
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.length === 0) {
      flushEvent();
      return;
    }
    if (line.startsWith("data:")) {
      const data = line.slice("data:".length).trimStart();
      eventDataLines.push(data);
      // Some MCP HTTP servers emit single-line JSON-RPC `data:` frames without trailing blank lines.
      const singleLine = decodeJsonRpcText(data);
      if (Option.isSome(singleLine) && singleLine.value.id === expectedId) {
        found = singleLine.value;
      }
    }
  };

  yield* stream.pipe(
    Stream.mapError((cause) => new McpHttpClientError({ reason: "network-error", method, cause })),
    Stream.mapEffect((chunk) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        return Effect.fail(new McpHttpClientError({ reason: "response-too-large", method }));
      }
      lineBuffer += decoder.decode(chunk, { stream: true });
      let newlineIndex = lineBuffer.indexOf("\n");
      while (newlineIndex !== -1 && found === undefined && failure === undefined) {
        const line = lineBuffer.slice(0, newlineIndex);
        lineBuffer = lineBuffer.slice(newlineIndex + 1);
        processLine(line);
        newlineIndex = lineBuffer.indexOf("\n");
      }
      if (failure !== undefined) return Effect.fail(failure);
      return Effect.succeed(found !== undefined);
    }),
    Stream.takeUntil((done) => done),
    Stream.runDrain,
  );

  if (found === undefined) {
    lineBuffer += decoder.decode();
    if (lineBuffer.length > 0) processLine(lineBuffer);
    flushEvent();
  }
  if (failure !== undefined) return yield* failure;
  return found;
});

const resultOf = (
  method: string,
  response: typeof JsonRpcResponseSchema.Type,
): Effect.Effect<unknown, McpHttpClientError> =>
  response.error !== undefined
    ? Effect.fail(
        new McpHttpClientError({
          reason: "rpc-error",
          method,
          ...(response.error.code === undefined ? {} : { rpcCode: response.error.code }),
          rpcMessage: response.error.message.slice(0, MAX_RPC_MESSAGE_CHARS),
        }),
      )
    : Effect.succeed(response.result);

/**
 * Opens a scoped Streamable HTTP MCP connection using Effect's `HttpClient`.
 * Terminates the remote session via `DELETE` when the scope closes.
 */
export const connectHttpMcp = Effect.fn("McpHttpClient.connect")(function* (
  options: McpHttpConnectOptions,
): Effect.fn.Return<McpHttpConnection, never, HttpClient.HttpClient | Scope.Scope> {
  const httpClient = yield* HttpClient.HttpClient;
  const defaultMaxBytes = options.maxResponseBytes ?? MCP_HTTP_DEFAULT_MAX_RESPONSE_BYTES;
  let sessionId: string | undefined;
  let protocolVersion: string | undefined;
  let nextId = 0;

  const withHeaders = (request: HttpClientRequest.HttpClientRequest) =>
    HttpClientRequest.setHeaders(request, {
      ...options.headers,
      accept: "application/json, text/event-stream",
      ...(sessionId === undefined ? {} : { "mcp-session-id": sessionId }),
      ...(protocolVersion === undefined ? {} : { "mcp-protocol-version": protocolVersion }),
    });

  const post = Effect.fnUntraced(function* (method: string, message: object) {
    const response = yield* httpClient
      .execute(
        HttpClientRequest.post(options.url).pipe(
          withHeaders,
          HttpClientRequest.setBody(
            HttpBody.text(JSON.stringify({ jsonrpc: "2.0", ...message }), "application/json"),
          ),
        ),
      )
      .pipe(
        Effect.mapError(
          (cause) => new McpHttpClientError({ reason: "network-error", method, cause }),
        ),
      );
    sessionId = response.headers["mcp-session-id"] ?? sessionId;
    if (response.status >= 200 && response.status < 300) return response;
    if (response.status === 401) {
      return yield* new McpHttpClientError({ reason: "needs-auth", status: 401, method });
    }
    if (response.status === 403) {
      return yield* new McpHttpClientError({ reason: "forbidden", status: 403, method });
    }
    if (response.status === 429) {
      return yield* new McpHttpClientError({ reason: "rate-limited", status: 429, method });
    }
    return yield* new McpHttpClientError({
      reason: "http-error",
      status: response.status,
      method,
    });
  });

  // Ending the session is a courtesy; servers expire abandoned ones.
  yield* Effect.addFinalizer(() =>
    sessionId === undefined
      ? Effect.void
      : httpClient
          .execute(HttpClientRequest.delete(options.url).pipe(withHeaders))
          .pipe(Effect.timeout(Duration.seconds(2)), Effect.ignore),
  );

  const notify = Effect.fnUntraced(function* (method: string, params?: object) {
    yield* post(method, params === undefined ? { method } : { method, params });
  });

  const request = Effect.fnUntraced(function* (
    method: string,
    params: object,
    requestOptions?: {
      readonly maxResponseBytes?: number | undefined;
      readonly sendCancelOnInterrupt?: boolean | undefined;
    },
  ): Effect.fn.Return<unknown, McpHttpClientError> {
    const id = ++nextId;
    const maxBytes = requestOptions?.maxResponseBytes ?? defaultMaxBytes;
    const run = Effect.gen(function* () {
      const response = yield* post(method, { id, method, params });
      const contentType = (response.headers["content-type"] ?? "").toLowerCase();
      const isEventStream = contentType.includes("text/event-stream");
      const envelope = isEventStream
        ? yield* parseSseForId(response.stream, id, maxBytes, method)
        : Option.getOrUndefined(
            decodeJsonRpcText(yield* readBoundedBytes(response.stream, maxBytes, method)),
          );
      if (envelope === undefined || envelope.id !== id) {
        return yield* new McpHttpClientError({ reason: "invalid-response", method });
      }
      const result = yield* resultOf(method, envelope);
      if (method === "initialize") {
        const version = (result as { readonly protocolVersion?: unknown } | null)?.protocolVersion;
        protocolVersion = typeof version === "string" ? version : MCP_HTTP_PROTOCOL_VERSION;
      }
      return result;
    });
    if (requestOptions?.sendCancelOnInterrupt !== true) {
      return yield* run;
    }
    return yield* run.pipe(
      Effect.onInterrupt(() =>
        notify("notifications/cancelled", { requestId: id, reason: "cancelled" }).pipe(
          Effect.timeout(Duration.millis(500)),
          Effect.ignore,
        ),
      ),
    );
  });

  const initialize = Effect.gen(function* () {
    const raw = yield* request("initialize", {
      protocolVersion: MCP_HTTP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: {
        name: options.clientName ?? "gustaf",
        version: options.clientVersion ?? "1",
      },
    });
    const initialized = yield* decodeInitialized(raw).pipe(
      Effect.mapError(
        (cause) =>
          new McpHttpClientError({ reason: "invalid-response", method: "initialize", cause }),
      ),
    );
    yield* notify("notifications/initialized");
    return initialized;
  });

  const listAll = Effect.fnUntraced(function* (method: string, key: "tools" | "resources") {
    const items: Array<unknown> = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MCP_HTTP_MAX_LIST_PAGES; page++) {
      const raw = yield* request(method, cursor === undefined ? {} : { cursor });
      const decoded = yield* decodeListPage(raw).pipe(
        Effect.mapError(
          (cause) => new McpHttpClientError({ reason: "invalid-response", method, cause }),
        ),
      );
      items.push(...(decoded[key] ?? []));
      cursor = decoded.nextCursor ?? undefined;
      if (cursor === undefined || cursor.length === 0 || seenCursors.has(cursor)) break;
      seenCursors.add(cursor);
    }
    return items;
  });

  const listTools = listAll("tools/list", "tools").pipe(
    Effect.flatMap((items) =>
      decodeTools(items).pipe(
        Effect.mapError(
          (cause) =>
            new McpHttpClientError({ reason: "invalid-response", method: "tools/list", cause }),
        ),
      ),
    ),
  );

  const listResources = listAll("resources/list", "resources");

  const callTool = Effect.fnUntraced(function* (
    name: string,
    args: Readonly<Record<string, unknown>>,
    callOptions?: { readonly maxResponseBytes?: number | undefined },
  ): Effect.fn.Return<McpHttpCallToolResult, McpHttpClientError> {
    const raw = yield* request(
      "tools/call",
      { name, arguments: args },
      {
        maxResponseBytes: callOptions?.maxResponseBytes,
        sendCancelOnInterrupt: true,
      },
    );
    const decoded = yield* decodeCallToolResult(raw).pipe(
      Effect.mapError(
        (cause) =>
          new McpHttpClientError({ reason: "invalid-response", method: "tools/call", cause }),
      ),
    );
    return {
      content: decoded.content ?? [],
      ...(decoded.structuredContent === undefined
        ? {}
        : { structuredContent: decoded.structuredContent }),
      isError: decoded.isError === true,
    };
  });

  return {
    request,
    notify,
    initialize,
    listTools,
    listResources,
    callTool,
  } satisfies McpHttpConnection;
});
