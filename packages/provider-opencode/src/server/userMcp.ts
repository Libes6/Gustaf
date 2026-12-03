import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";

const sha256Hex = Effect.fn("userMcp.sha256Hex")(function* (value: string) {
  const crypto = yield* Digest.Digest;
  const digest = yield* crypto
    .digest(Digest.sha256, new TextEncoder().encode(value))
    .pipe(Effect.orDie);
  return Hex.encode(digest);
});

/** Every user MCP server this thread registers with OpenCode starts with this prefix. */
export const userMcpPrefix = Effect.fn("userMcpPrefix")(function* (threadId: string) {
  return `u-${(yield* sha256Hex(threadId)).slice(0, 8)}-`;
});

/**
 * OpenCode shares a directory's MCP servers between its sessions, so each name carries its
 * thread. It stays short because OpenCode hides tools for names over 64 characters.
 */
export const userMcpServerName = Effect.fn("userMcpServerName")(function* (
  threadId: string,
  id: string,
) {
  const prefix = yield* userMcpPrefix(threadId);
  const hash = (yield* sha256Hex(id)).slice(0, 8);
  // Reserve 40 characters for the separator and tool name; hash before truncating the readable id.
  return `${prefix}${hash}-${id.replaceAll(/[^a-zA-Z0-9_-]/g, "_").slice(0, 4)}`;
});

/** Tells a changed server config from an unchanged one without keeping its secrets in memory. */
export const userMcpConfigKey = (server: unknown) => sha256Hex(JSON.stringify(server));

/** Matches the tools of every thread's user MCP servers. */
export const USER_MCP_PERMISSION = "u-*";
