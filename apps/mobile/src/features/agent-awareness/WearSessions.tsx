import { useEffect, useRef } from "react";
import { useAtomValue } from "@effect/atom-react";
import { CommandId, MessageId, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useWorkspaceState } from "../../state/workspace";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { resolveWearSession } from "./resolveWearSession";
import { wearSessionSync } from "./androidNotifications";

import { Atom } from "effect/reactivity";
import * as Effect from "effect/Effect";
import { ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";

import { ThreadSnapshotLoader } from "@t3tools/client-runtime/state/threads";

const recentMessages = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((threadId: EnvironmentThreadShell["id"]) =>
    connectionAtomRuntime.atom(
      Effect.gen(function* () {
        const prepared = appAtomRegistry.get(
          environmentSession.preparedConnectionValueAtom(environmentId),
        );
        if (prepared._tag === "None") return null;
        const loader = yield* ThreadSnapshotLoader.ThreadSnapshotLoader;
        const result = yield* loader.load(prepared.value, threadId);
        if (result._tag !== "present") return null;
        return result.snapshot.projection.visibleTurnItems
          .flatMap(({ item }) =>
            (item.type === "assistant_message" || item.type === "user_message") && item.text?.trim()
              ? [
                  {
                    role: item.type,
                    text: item.text.length > 600 ? item.text.slice(0, 599) + "…" : item.text,
                  },
                ]
              : [],
          )
          .slice(-6);
      }),
    ),
  ),
);

const fullList = Atom.family((id: EnvironmentId) =>
  connectionAtomRuntime.atom(
    Effect.gen(function* () {
      const prepared = appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(id));
      if (prepared._tag === "None") return null;
      const loader = yield* ShellSnapshotLoader.ShellSnapshotLoader;
      const snapshot = yield* loader.load(prepared.value);
      if (snapshot._tag === "None" || !("threads" in snapshot.value)) return null;
      return snapshot.value.threads.map((t) => presentThreadShell(id, t));
    }),
  ),
);

export function WearSessions() {
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const { environments } = useWorkspaceState();
  const gt = useGT();
  const listed = useRef<ReadonlyArray<EnvironmentThreadShell>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Answer requests from the paired Wear OS client.
  useEffect(() => {
    const bridge = wearSessionSync;
    if (!bridge?.completeWearRequest) return;
    const subscription = bridge.addListener("wearRequest", ({ key, payload }) => {
      const respond = async () => {
        const request = JSON.parse(payload);
        const enabled = environments.filter((env) => env.isEnabled);
        if (request.action === "list" && (request.offset === 0 || !listed.current.length)) {
          const results = await Promise.all(
            enabled.map(async (env) => {
              const result = await executeAtomQuery(appAtomRegistry, fullList(env.environmentId), {
                label: "watch sessions",
                refresh: true,
                reportFailure: false,
              });
              return result._tag === "Success" && result.value !== null
                ? result.value
                : threads.filter((t) => t.environmentId === env.environmentId);
            }),
          );
          listed.current = results
            .flat()
            .filter((t) => !t.archivedAt)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        }
        const visible = listed.current.filter((t) =>
          enabled.some((env) => env.environmentId === t.environmentId),
        );
        if (request.action === "list") {
          const start = Number.isSafeInteger(request.offset) ? Math.max(0, request.offset) : 0;
          const rows = visible.slice(start, start + 20).map((t) => ({
            environment: t.environmentId,
            thread: t.id,
            title: t.title.slice(0, 160),
            host: environments.find((env) => env.environmentId === t.environmentId)
              ?.environmentLabel,
            status: t.hasPendingApprovals
              ? gt("Approval needed")
              : t.hasPendingUserInput
                ? gt("Needs your input")
                : (t.runtime?.status ?? t.latestRun?.status),
          }));
          bridge.completeWearRequest(key, JSON.stringify({ rows, total: visible.length }));
          return;
        }
        const target =
          request.action === "reply" || request.action === "history"
            ? await resolveWearSession(request, visible, enabled, async (id) => {
                const result = await executeAtomQuery(appAtomRegistry, fullList(id), {
                  label: "watch session lookup",
                  refresh: true,
                  reportFailure: false,
                });
                return result._tag === "Success" ? result.value : null;
              })
            : undefined;
        if (target && request.action === "history") {
          const history = await executeAtomQuery(
            appAtomRegistry,
            recentMessages(target.environmentId)(target.id),
            {
              label: "watch history",
              refresh: true,
              reportFailure: false,
            },
          );
          if (history._tag !== "Success" || history.value === null) {
            bridge.completeWearRequest(key, '{"error":true}');
            return;
          }
          bridge.completeWearRequest(key, JSON.stringify({ messages: history.value }));
          return;
        }
        if (
          request.action !== "reply" ||
          !target ||
          typeof request.text !== "string" ||
          !request.text.trim() ||
          request.text.length > 4000 ||
          typeof request.id !== "string" ||
          !/^[0-9a-f-]{36}$/i.test(request.id)
        ) {
          bridge.completeWearRequest(key, '{"error":true}');
          return;
        }
        await enqueueThreadOutboxMessage({
          environmentId: target.environmentId,
          threadId: target.id,
          text: request.text.trim(),
          commandId: CommandId.make(request.id),
          messageId: MessageId.make(request.id),
          attachments: [],
          dispatchMode: "queue",
          createdAt: new Date().toISOString(),
        });
        bridge.completeWearRequest(key, '{"queued":true}');
      };
      void respond().catch(() => bridge.completeWearRequest(key, '{"error":true}'));
    });
    return () => subscription.remove();
  }, [threads, environments, gt]);
  return null;
}
