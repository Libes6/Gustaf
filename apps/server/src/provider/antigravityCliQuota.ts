import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import * as Schema from "effect/Schema";

const UsageResponse = Schema.fromJsonString(
  Schema.Struct({
    status: Schema.Literal("SUCCESS"),
    command: Schema.Struct({
      name: Schema.Literal("usage"),
      data: Schema.Struct({
        groups: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            buckets: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                window: Schema.String,
                remaining_fraction: Schema.Number.check(
                  Schema.isBetween({ minimum: 0, maximum: 1 }),
                ),
                reset_time: Schema.optionalKey(Schema.String),
              }),
            ),
          }),
        ),
      }),
    }),
  }),
);
const decodeUsage = Schema.decodeUnknownOption(UsageResponse);

export function parseAntigravityCliQuota(stdout: string): ServerProviderUsageWindow[] {
  const response = decodeUsage(stdout.trim());
  if (response._tag === "None") return [];
  const windows = new Map<string, ServerProviderUsageWindow>();
  for (const group of response.value.command.data.groups) {
    for (const bucket of group.buckets) {
      const id = bucket.id.trim();
      const name = group.name.trim();
      if (!id || !name || (bucket.window !== "5h" && bucket.window !== "weekly")) continue;
      const weekly = bucket.window === "weekly";
      const reset = Date.parse(bucket.reset_time ?? "");
      windows.set(id, {
        id,
        kind: weekly ? "weekly" : "session",
        label: `${name} · ${weekly ? "Weekly" : "5 hours"}`,
        usedPercent: (1 - bucket.remaining_fraction) * 100,
        windowDurationMins: weekly ? 7 * 24 * 60 : 5 * 60,
        ...(reset > 0 ? { resetsAt: DateTime.formatIso(DateTime.makeUnsafe(reset)) } : {}),
      });
    }
  }
  return [...windows.values()];
}
