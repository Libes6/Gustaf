import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import {
  mergeOlderHistoryIntoProjection,
  mergeOlderSubagentsIntoProjection,
  mergeRestoredHistoryMessagesIntoProjection,
} from "./threadHistoryMerge.ts";
import { applyOrchestrationV2ProjectionEvent } from "./orchestrationV2Projection.ts";
import { derivePendingThreadRequests } from "./threadRequests.ts";

const NOW = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");

function row(index: number) {
  const id = `item-${index}` as never;
  return {
    position: index,
    visibility: "local",
    sourceThreadId: v2ThreadId,
    sourceItemId: id,
    item: {
      id,
      type: "command_execution",
      threadId: v2ThreadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: index + 1,
      status: "completed",
      title: `Command ${index}`,
      input: `cmd-${index}`,
      output: `out-${index}`,
      exitCode: 0,
      startedAt: NOW,
      completedAt: NOW,
      updatedAt: NOW,
    },
  } satisfies OrchestrationV2ProjectedTurnItem;
}

describe("threadHistoryMerge", () => {
  it("fills activity around partial messages in canonical order and preserves live edits", () => {
    const initial = { ...v2Projection, turnItems: [row(4).item], visibleTurnItems: [row(4)] };
    const preview = [row(1), row(3)];
    const partial = mergeOlderHistoryIntoProjection(initial, preview);
    const updated = { ...row(1), item: { ...row(1).item, title: "newer live title" } };
    const live = {
      ...partial,
      visibleTurnItems: partial.visibleTurnItems.map((entry) =>
        entry.sourceItemId === updated.sourceItemId ? updated : entry,
      ),
      turnItems: partial.turnItems.map((item) =>
        item.id === updated.item.id ? updated.item : item,
      ),
    };
    const complete = mergeOlderHistoryIntoProjection(live, [row(0), row(1), row(2), row(3)]);
    expect(complete.visibleTurnItems.map((entry) => entry.sourceItemId)).toEqual([
      "item-0",
      "item-1",
      "item-2",
      "item-3",
      "item-4",
    ]);
    expect(complete.visibleTurnItems[1]?.item).toBe(updated.item);
    expect(complete.visibleTurnItems.map((entry) => entry.position)).toEqual([0, 1, 2, 3, 4]);
    expect(new Set(complete.turnItems.map((item) => item.id)).size).toBe(5);
    const anchorItem = {
      ...updated.item,
      deferredWork: { cursor: "work", itemCount: 4, lastOrdinal: 5 },
    };
    const deferred = {
      ...live,
      turnItems: live.turnItems.map((item) => (item.id === anchorItem.id ? anchorItem : item)),
      visibleTurnItems: live.visibleTurnItems.map((entry) =>
        entry.item.id === anchorItem.id ? { ...entry, item: anchorItem } : entry,
      ),
    };
    const loadedWork = mergeOlderHistoryIntoProjection(deferred, [row(1), row(2), row(3)], {
      anchorId: anchorItem.id,
      nextCursor: null,
    });
    expect(loadedWork.visibleTurnItems.map((entry) => entry.sourceItemId)).toEqual([
      "item-1",
      "item-2",
      "item-3",
      "item-4",
    ]);
    expect(loadedWork.visibleTurnItems[0]?.item.title).toBe("newer live title");
    expect(loadedWork.visibleTurnItems[0]?.item.deferredWork).toBeUndefined();
    const hidden = {
      ...partial,
      visibleTurnItems: partial.visibleTurnItems.filter(
        (entry) => entry.sourceItemId !== preview[0]!.sourceItemId,
      ),
    };
    const hiddenComplete = mergeOlderHistoryIntoProjection(hidden, [
      row(0),
      row(1),
      row(2),
      row(3),
    ]);
    expect(hiddenComplete.visibleTurnItems.map((entry) => entry.sourceItemId)).toEqual([
      "item-0",
      "item-2",
      "item-3",
      "item-4",
    ]);
  });

  it("prepends older rows and dedupes by source identity", () => {
    const recent = [row(2), row(3)];
    const projection = {
      ...v2Projection,
      turnItems: recent.map((entry) => entry.item),
      visibleTurnItems: recent.map((entry, position) => ({ ...entry, position })),
    };
    const older = [row(0), row(1), row(2)];
    const merged = mergeOlderHistoryIntoProjection(projection, older);
    expect(merged.visibleTurnItems.map((entry) => entry.sourceItemId)).toEqual([
      "item-0",
      "item-1",
      "item-2",
      "item-3",
    ]);
    expect(merged.visibleTurnItems.map((entry) => entry.position)).toEqual([0, 1, 2, 3]);
    expect(merged.turnItems.map((item) => item.id)).toEqual([
      "item-2",
      "item-3",
      "item-0",
      "item-1",
    ]);
  });

  it("adds older subagent records and keeps the newer record of one already held", () => {
    const subagent = (id: string, model: string) =>
      ({ id, model, status: "completed" }) as unknown as OrchestrationV2Subagent;
    const live = subagent("agent-live", "claude-sonnet-live");
    const projection = { ...v2Projection, subagents: [live] };
    const merged = mergeOlderSubagentsIntoProjection(projection, [
      subagent("agent-old", "claude-haiku-4-5-20251001"),
      subagent("agent-live", "claude-sonnet-stale"),
    ]);
    expect(merged.subagents.map((agent) => [agent.id, agent.model])).toEqual([
      ["agent-old", "claude-haiku-4-5-20251001"],
      ["agent-live", "claude-sonnet-live"],
    ]);
    expect(mergeOlderSubagentsIntoProjection(projection, undefined)).toBe(projection);
  });

  it("fills inherited activity without confusing identical item IDs from different source threads", () => {
    const inherited = (index: number) => ({
      ...row(index),
      visibility: "inherited" as const,
      sourceThreadId: "fork-source" as never,
    });
    const local = row(1);
    const preview = { ...inherited(1), item: { ...row(1).item, title: "newer inherited title" } };
    const projection = {
      ...v2Projection,
      turnItems: [local.item],
      visibleTurnItems: [preview, local],
    };
    const merged = mergeOlderHistoryIntoProjection(projection, [inherited(0), inherited(1)]);
    expect(
      merged.visibleTurnItems.map((entry) => [entry.sourceThreadId, entry.sourceItemId]),
    ).toEqual([
      ["fork-source", "item-0"],
      ["fork-source", "item-1"],
      [v2ThreadId, "item-1"],
    ]);
    expect(merged.visibleTurnItems[1]?.item).toBe(preview.item);
    expect(merged.turnItems).toEqual([local.item]);
    expect(mergeOlderHistoryIntoProjection(merged, [inherited(0), inherited(1)])).toBe(merged);
  });

  it("retains live rows that arrived after the older page was fetched", () => {
    const live = [row(5), row(6)];
    const projection = {
      ...v2Projection,
      turnItems: live.map((entry) => entry.item),
      visibleTurnItems: live.map((entry, position) => ({ ...entry, position })),
    };
    const older = [row(3), row(4)];
    const merged = mergeOlderHistoryIntoProjection(projection, older);
    expect(merged.visibleTurnItems.map((entry) => entry.sourceItemId)).toEqual([
      "item-3",
      "item-4",
      "item-5",
      "item-6",
    ]);
  });

  it("keeps an older answer before a full page that only covers the later part of a conversation page", () => {
    const [question, olderAnswer, reasoningA, reasoningB, reasoningC, newerAnswer] = [
      row(0),
      row(1),
      row(2),
      row(3),
      row(4),
      row(5),
    ];
    const window = [row(6), row(7)];
    const projection = {
      ...v2Projection,
      turnItems: window.map((entry) => entry.item),
      visibleTurnItems: window.map((entry, position) => ({ ...entry, position })),
    };
    const conversation = mergeOlderHistoryIntoProjection(projection, [
      question,
      olderAnswer,
      newerAnswer,
    ]);
    const full = mergeOlderHistoryIntoProjection(conversation, [
      reasoningA,
      reasoningB,
      reasoningC,
      newerAnswer,
    ]);
    expect(full.visibleTurnItems.map((entry) => entry.sourceItemId)).toEqual([
      "item-0",
      "item-1",
      "item-2",
      "item-3",
      "item-4",
      "item-5",
      "item-6",
      "item-7",
    ]);
  });

  it("does not resurrect a local item hidden while an older page was in flight", () => {
    const stalePageRow = row(1);
    const currentItem = {
      ...stalePageRow.item,
      output: "newer live output",
      updatedAt: DateTime.makeUnsafe("2026-06-20T00:00:01.000Z"),
    };
    const projection = {
      ...v2Projection,
      turnItems: [currentItem],
      visibleTurnItems: [],
    };

    const merged = mergeOlderHistoryIntoProjection(projection, [stalePageRow]);

    expect(merged).toBe(projection);
    expect(merged.turnItems).toEqual([currentItem]);
    expect(merged.visibleTurnItems).toEqual([]);
  });

  it("retains merged older rows when a live turn-item update arrives", () => {
    const recent = [row(2), row(3)];
    const projection = {
      ...v2Projection,
      turnItems: recent.map((entry) => entry.item),
      visibleTurnItems: recent.map((entry, position) => ({ ...entry, position })),
    };
    const merged = mergeOlderHistoryIntoProjection(projection, [row(0), row(1)]);
    const liveItem = {
      ...row(3).item,
      output: "streamed",
    };
    const next = applyOrchestrationV2ProjectionEvent(merged, {
      id: "event-live-item" as never,
      type: "turn-item.updated",
      threadId: v2ThreadId,
      occurredAt: NOW,
      payload: liveItem,
    } as never);
    expect(next?.visibleTurnItems.map((entry) => entry.sourceItemId)).toEqual([
      "item-0",
      "item-1",
      "item-2",
      "item-3",
    ]);
    expect(next?.visibleTurnItems[3]?.item).toEqual(liveItem);
  });

  // regression: #25806 a pending question card retained outside the window shows when paged in
  it.each(["completed", "rolled_back"] as const)(
    "keeps a pending question actionable when paging a %s run",
    (status) => {
      const recent = row(5);
      const runId = "question-run" as never;
      const nodeId = "question-node" as never;
      const card = {
        id: "item-question" as never,
        type: "user_input_request" as const,
        threadId: v2ThreadId,
        runId,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "running" as const,
        title: null,
        requestId: "request-question" as never,
        responseMode: "message" as const,
        questions: [{ id: "scope", header: "Scope", question: "Which scope?", options: [] }],
        startedAt: NOW,
        completedAt: null,
        updatedAt: NOW,
      };
      const coldOpen = {
        ...v2Projection,
        runs: [
          {
            id: runId,
            threadId: v2ThreadId,
            ordinal: 1,
            providerInstanceId: v2Projection.thread.providerInstanceId,
            modelSelection: v2Projection.thread.modelSelection,
            providerThreadId: null,
            userMessageId: "question-message" as never,
            rootNodeId: nodeId,
            activeAttemptId: null,
            status,
            requestedAt: NOW,
            startedAt: NOW,
            completedAt: NOW,
            checkpointId: null,
            contextHandoffId: null,
          },
        ],
        runtimeRequests: [
          {
            id: card.requestId,
            nodeId,
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "user_input" as const,
            status: "pending" as const,
            responseCapability: { type: "message" as const },
            createdAt: NOW,
            resolvedAt: null,
          },
        ],
        turnItems: [card, recent.item],
        visibleTurnItems: [{ ...recent, position: 0 }],
      };

      // A row of the run that was never in the window, such as one paged in after a rollback.
      const ran = { ...row(1), item: { ...row(1).item, runId } };
      const merged = mergeOlderHistoryIntoProjection(coldOpen, [
        { ...row(0), position: 0 },
        ran,
        {
          position: 1,
          visibility: "local",
          sourceThreadId: v2ThreadId,
          sourceItemId: card.id,
          item: card,
        },
      ]);

      expect(merged.visibleTurnItems.map((entry) => String(entry.sourceItemId))).toEqual(
        status === "rolled_back"
          ? ["item-0", "item-5"]
          : ["item-0", "item-1", "item-question", "item-5"],
      );
      expect(merged.turnItems).toContain(card);
      const pending = derivePendingThreadRequests(merged).userInputs;
      expect(pending).toEqual(derivePendingThreadRequests(coldOpen).userInputs);
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        requestId: card.requestId,
        dismissible: true,
        questions: card.questions.map((question) => ({ ...question, multiSelect: false })),
      });
    },
  );

  it("keeps a history-page interrupt result visible when its request was retained at cold open", () => {
    const runId = "run-interrupt-cold" as never;
    const nodeId = "node-interrupt-cold" as never;
    const recent = row(5);
    const requestItem = {
      id: "item-interrupt-request" as never,
      type: "run_interrupt_request" as const,
      threadId: v2ThreadId,
      runId,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed" as const,
      title: null,
      message: "Stopping",
      startedAt: NOW,
      completedAt: NOW,
      updatedAt: NOW,
    };
    const resultItem = {
      id: "item-interrupt-result" as never,
      type: "run_interrupt_result" as const,
      threadId: v2ThreadId,
      runId,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 2,
      status: "completed" as const,
      title: null,
      message: "Stopped",
      startedAt: NOW,
      completedAt: NOW,
      updatedAt: NOW,
    };
    const resultRow = {
      position: 0,
      visibility: "local" as const,
      sourceThreadId: v2ThreadId,
      sourceItemId: resultItem.id,
      item: resultItem,
    };
    const coldOpen = {
      ...v2Projection,
      runs: [
        {
          id: runId,
          threadId: v2ThreadId,
          ordinal: 1,
          providerInstanceId: "codex" as never,
          modelSelection: { instanceId: "codex" as never, model: "gpt-5" },
          providerThreadId: null,
          userMessageId: "message-1" as never,
          rootNodeId: nodeId,
          activeAttemptId: null,
          status: "running" as const,
          requestedAt: NOW,
          startedAt: NOW,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      ],
      attempts: [
        {
          id: "attempt-1" as never,
          runId,
          attemptOrdinal: 1,
          rootNodeId: nodeId,
          providerInstanceId: "codex" as never,
          providerThreadId: "provider-thread-1" as never,
          providerTurnId: null,
          reason: "initial" as const,
          status: "running" as const,
          startedAt: NOW,
          completedAt: null,
        },
      ],
      turnItems: [requestItem, recent.item],
      visibleTurnItems: [{ ...recent, position: 0 }],
    };

    const requestMerged = mergeOlderHistoryIntoProjection(coldOpen, [
      {
        position: 0,
        visibility: "local",
        sourceThreadId: v2ThreadId,
        sourceItemId: requestItem.id,
        item: requestItem,
      },
    ]);
    expect(requestMerged.visibleTurnItems.map((entry) => String(entry.sourceItemId))).toEqual([
      "item-interrupt-request",
      "item-5",
    ]);

    const rolledBackRequestMerged = mergeOlderHistoryIntoProjection(
      {
        ...coldOpen,
        runs: coldOpen.runs.map((run) => ({
          ...run,
          status: "rolled_back" as const,
          completedAt: NOW,
        })),
      },
      [
        {
          position: 0,
          visibility: "local",
          sourceThreadId: v2ThreadId,
          sourceItemId: requestItem.id,
          item: requestItem,
        },
      ],
    );
    expect(
      rolledBackRequestMerged.visibleTurnItems.map((entry) => String(entry.sourceItemId)),
    ).toEqual(["item-5"]);

    const merged = mergeOlderHistoryIntoProjection(coldOpen, [resultRow]);
    expect(merged.visibleTurnItems.map((entry) => String(entry.sourceItemId))).toEqual([
      "item-interrupt-result",
      "item-5",
    ]);
    expect(merged.turnItems.some((item) => item.type === "run_interrupt_request")).toBe(true);
    expect(merged.turnItems.some((item) => item.type === "run_interrupt_result")).toBe(true);

    const attemptSuperseded = applyOrchestrationV2ProjectionEvent(
      merged,
      {
        id: "event-attempt-superseded" as never,
        type: "run-attempt.updated",
        threadId: v2ThreadId,
        runId,
        occurredAt: NOW,
        payload: {
          id: "attempt-1" as never,
          runId,
          attemptOrdinal: 1,
          rootNodeId: nodeId,
          providerInstanceId: "codex" as never,
          providerThreadId: "provider-thread-1" as never,
          providerTurnId: null,
          reason: "initial",
          status: "superseded",
          startedAt: NOW,
          completedAt: NOW,
        },
      } as never,
      { partialTimeline: true },
    );

    expect(attemptSuperseded?.visibleTurnItems.map((entry) => String(entry.sourceItemId))).toEqual([
      "item-interrupt-result",
      "item-5",
    ]);

    const withoutRequest = {
      ...merged,
      turnItems: merged.turnItems.filter((item) => item.type !== "run_interrupt_request"),
    };
    const hidden = applyOrchestrationV2ProjectionEvent(
      withoutRequest,
      {
        id: "event-attempt-superseded-missing" as never,
        type: "run-attempt.updated",
        threadId: v2ThreadId,
        runId,
        occurredAt: NOW,
        payload: {
          id: "attempt-1" as never,
          runId,
          attemptOrdinal: 1,
          rootNodeId: nodeId,
          providerInstanceId: "codex" as never,
          providerThreadId: "provider-thread-1" as never,
          providerTurnId: null,
          reason: "initial",
          status: "superseded",
          startedAt: NOW,
          completedAt: NOW,
        },
      } as never,
      { partialTimeline: true },
    );
    expect(hidden?.visibleTurnItems.map((entry) => String(entry.sourceItemId))).toEqual(["item-5"]);
  });
  it("restores pruned backing messages from history pages without clobbering retained pending-task or workflow references", () => {
    const bgRunId = "run-bg-task" as never;
    const activeRunId = "run-active" as never;
    const promptId = "msg-prompt" as never;
    const bgAssistantId = "msg-bg-assistant" as never;
    const delegatedId = "msg-delegated" as never;
    const early1Id = "msg-early-1" as never;
    const early2Id = "msg-early-2" as never;
    const latestAssistantId = "msg-latest" as never;
    const t0 = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
    const t1 = DateTime.makeUnsafe("2026-06-20T00:00:01.000Z");
    const t2 = DateTime.makeUnsafe("2026-06-20T00:00:02.000Z");
    const t3 = DateTime.makeUnsafe("2026-06-20T00:00:03.000Z");
    const t4 = DateTime.makeUnsafe("2026-06-20T00:00:04.000Z");
    const t5 = DateTime.makeUnsafe("2026-06-20T00:00:05.000Z");

    const retainedMessages = [
      {
        id: promptId,
        threadId: v2ThreadId,
        runId: bgRunId,
        nodeId: null,
        role: "user" as const,
        text: "Start background task",
        attachments: [],
        streaming: false,
        workflowScript: true,
        createdBy: "user" as const,
        creationSource: "web" as const,
        createdAt: t0,
        updatedAt: t0,
      },
      {
        id: bgAssistantId,
        threadId: v2ThreadId,
        runId: bgRunId,
        nodeId: null,
        role: "assistant" as const,
        text: "Running bg_task_1",
        attachments: [],
        streaming: false,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
        createdAt: t1,
        updatedAt: t1,
      },
      {
        id: delegatedId,
        threadId: v2ThreadId,
        runId: activeRunId,
        nodeId: null,
        role: "user" as const,
        text: "Subagent done",
        attachments: [],
        streaming: false,
        delegatedCompletion: { parentRunId: bgRunId, generation: 1, taskIds: ["task-1" as never] },
        createdBy: "system" as const,
        creationSource: "server" as const,
        createdAt: t2,
        updatedAt: t2,
      },
      {
        id: latestAssistantId,
        threadId: v2ThreadId,
        runId: activeRunId,
        nodeId: null,
        role: "assistant" as const,
        text: "Latest progress",
        attachments: [],
        streaming: false,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
        createdAt: t5,
        updatedAt: t5,
      },
    ];
    const recentRow = row(10);
    const coldSnapshot: OrchestrationV2ThreadProjection = {
      ...v2Projection,
      runs: [
        {
          id: bgRunId,
          threadId: v2ThreadId,
          ordinal: 1,
          providerInstanceId: v2Projection.thread.providerInstanceId,
          modelSelection: v2Projection.thread.modelSelection,
          providerThreadId: null,
          userMessageId: promptId,
          rootNodeId: null,
          activeAttemptId: null,
          status: "completed",
          requestedAt: t0,
          startedAt: t0,
          completedAt: t1,
          checkpointId: null,
          contextHandoffId: null,
        },
        {
          id: activeRunId,
          threadId: v2ThreadId,
          ordinal: 2,
          providerInstanceId: v2Projection.thread.providerInstanceId,
          modelSelection: v2Projection.thread.modelSelection,
          providerThreadId: null,
          userMessageId: delegatedId,
          rootNodeId: null,
          activeAttemptId: null,
          status: "running",
          requestedAt: t2,
          startedAt: t2,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      ],
      providerThreads: [
        {
          id: "pt-active" as never,
          driver: "claudeAgent" as never,
          providerInstanceId: v2Projection.thread.providerInstanceId,
          providerSessionId: null,
          appThreadId: v2ThreadId,
          ownerNodeId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "active",
          firstRunOrdinal: 1,
          lastRunOrdinal: 2,
          handoffIds: [],
          forkedFrom: null,
          pendingBackgroundTasks: [{ kind: "command", taskId: "bg_task_1", runId: bgRunId }],
          contextUsage: null,
          nativeMetadata: null,
          goal: null,
          createdAt: t0,
          updatedAt: t5,
        },
      ],
      messages: retainedMessages,
      turnItems: [recentRow.item],
      visibleTurnItems: [{ ...recentRow, position: 0 }],
    };

    const bgCmdRow: OrchestrationV2ProjectedTurnItem = {
      position: 0,
      visibility: "local",
      sourceThreadId: v2ThreadId,
      sourceItemId: "item-bg-cmd" as never,
      item: {
        id: "item-bg-cmd" as never,
        type: "command_execution",
        threadId: v2ThreadId,
        runId: bgRunId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: {
          driver: "claudeAgent" as never,
          nativeId: "bg_task_1",
          strength: "strong",
        },
        parentItemId: null,
        ordinal: 1,
        status: "completed",
        title: "tail -f dev.log",
        input: "tail -f dev.log",
        exitCode: 0,
        startedAt: t1,
        completedAt: t1,
        updatedAt: t1,
      },
    };
    const delegatedRow: OrchestrationV2ProjectedTurnItem = {
      position: 1,
      visibility: "local",
      sourceThreadId: v2ThreadId,
      sourceItemId: "item-delegated" as never,
      item: {
        id: "item-delegated" as never,
        type: "user_message",
        threadId: v2ThreadId,
        runId: activeRunId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "completed",
        title: null,
        createdBy: "system",
        creationSource: "server",
        messageId: delegatedId,
        inputIntent: "turn_start",
        text: "Subagent done",
        attachments: [],
        startedAt: t2,
        completedAt: t2,
        updatedAt: t2,
      },
    };
    const earlyAssistantRow = (
      ordinal: number,
      id: typeof early1Id,
      text: string,
      at: DateTime.Utc,
    ): OrchestrationV2ProjectedTurnItem => ({
      position: ordinal,
      visibility: "local",
      sourceThreadId: v2ThreadId,
      sourceItemId: `item-${id}` as never,
      item: {
        id: `item-${id}` as never,
        type: "assistant_message",
        threadId: v2ThreadId,
        runId: activeRunId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal,
        status: "completed",
        title: null,
        messageId: id,
        text,
        streaming: false,
        startedAt: at,
        completedAt: at,
        updatedAt: at,
      },
    });

    // Work-only page keeps projection.messages referentially identical while preserving bg_task_1 ref.
    const withBgCmd = mergeOlderHistoryIntoProjection(coldSnapshot, [bgCmdRow]);
    expect(withBgCmd.messages).toBe(coldSnapshot.messages);
    expect(mergeRestoredHistoryMessagesIntoProjection(withBgCmd, [bgCmdRow])).toBe(withBgCmd);
    expect(
      withBgCmd.turnItems.find((item) => item.id === bgCmdRow.item.id)?.nativeItemRef?.nativeId,
    ).toBe("bg_task_1");

    // mergeOlderHistoryIntoProjection stays focused on turnItems/visibleTurnItems so real
    // page.messages merges can run before derived fallback restoration from page.items.
    const olderPage = [
      bgCmdRow,
      delegatedRow,
      earlyAssistantRow(3, early1Id, "Early step 1", t3),
      earlyAssistantRow(4, early2Id, "Early step 2", t4),
    ];
    const mergedItems = mergeOlderHistoryIntoProjection(withBgCmd, olderPage);
    expect(mergedItems.messages).toBe(withBgCmd.messages);

    // Simulate a returned authoritative page.messages record for early1Id merged before fallback
    // restoration, proving strict precedence: live messages -> returned records -> inferred fallback.
    const authoritativeEarly1: OrchestrationV2ConversationMessage = {
      id: early1Id,
      threadId: v2ThreadId,
      runId: activeRunId,
      nodeId: null,
      role: "assistant",
      text: "Authoritative early step 1",
      attachments: [],
      streaming: false,
      createdBy: "agent",
      creationSource: "provider",
      createdAt: t3,
      updatedAt: t3,
    };
    const withReturnedRecords: OrchestrationV2ThreadProjection = {
      ...mergedItems,
      messages: [
        ...mergedItems.messages.slice(0, 3),
        authoritativeEarly1,
        ...mergedItems.messages.slice(3),
      ],
    };

    const merged = mergeRestoredHistoryMessagesIntoProjection(withReturnedRecords, olderPage);
    expect(merged.messages.map((message) => message.id)).toEqual([
      promptId,
      bgAssistantId,
      delegatedId,
      early1Id,
      early2Id,
      latestAssistantId,
    ]);
    expect(merged.messages.find((m) => m.id === delegatedId)).toBe(retainedMessages[2]);
    expect(merged.messages.find((m) => m.id === promptId)?.workflowScript).toBe(true);
    expect(merged.messages.find((m) => m.id === early1Id)).toBe(authoritativeEarly1);
    expect(merged.messages.find((m) => m.id === early2Id)?.text).toBe("Early step 2");
    expect(merged.providerThreads[0]?.pendingBackgroundTasks).toEqual([
      { kind: "command", taskId: "bg_task_1", runId: bgRunId },
    ]);
    expect(mergeOlderHistoryIntoProjection(merged, olderPage)).toBe(merged);
    expect(mergeRestoredHistoryMessagesIntoProjection(merged, olderPage)).toBe(merged);
  });

  it("skips rolled-back runs and orders restored messages ahead of queued prompts while keeping workflowScript first", () => {
    const makeMessage = (
      id: string,
      role: "user" | "assistant",
      text: string,
      seconds: number,
      runId: string,
    ): OrchestrationV2ConversationMessage => ({
      id: id as never,
      threadId: v2ThreadId,
      runId: runId as never,
      nodeId: `node-${runId}` as never,
      role,
      text,
      attachments: [],
      streaming: false,
      createdBy: role === "user" ? "user" : "agent",
      creationSource: role === "user" ? "web" : "provider",
      createdAt: DateTime.makeUnsafe(`2026-06-20T00:00:${String(seconds).padStart(2, "0")}.000Z`),
      updatedAt: DateTime.makeUnsafe(`2026-06-20T00:00:${String(seconds).padStart(2, "0")}.000Z`),
    });
    const makeMessageRow = (
      ordinal: number,
      id: string,
      messageId: string,
      role: "user" | "assistant",
      text: string,
      seconds: number,
      runId: string,
      options?: { readonly textOmitted?: true; readonly inherited?: true },
    ): OrchestrationV2ProjectedTurnItem => {
      const at = DateTime.makeUnsafe(`2026-06-20T00:00:${String(seconds).padStart(2, "0")}.000Z`);
      return {
        position: ordinal,
        visibility: options?.inherited ? "inherited" : "local",
        sourceThreadId: options?.inherited ? ("fork-source" as never) : v2ThreadId,
        sourceItemId: id as never,
        item:
          role === "user"
            ? {
                ...row(ordinal).item,
                id: id as never,
                runId: runId as never,
                type: "user_message",
                createdBy: "user",
                creationSource: "web",
                inputIntent: "turn_start",
                messageId: messageId as never,
                text,
                ...(options?.textOmitted ? { textOmitted: true as const } : {}),
                attachments: [],
                ordinal,
                startedAt: at,
                completedAt: at,
                updatedAt: at,
              }
            : {
                ...row(ordinal).item,
                id: id as never,
                runId: runId as never,
                type: "assistant_message",
                messageId: messageId as never,
                text,
                ...(options?.textOmitted ? { textOmitted: true as const } : {}),
                streaming: false,
                ordinal,
                startedAt: at,
                completedAt: at,
                updatedAt: at,
              },
      };
    };

    const workflowMsg: OrchestrationV2ConversationMessage = {
      ...makeMessage("msg-workflow", "user", "Workflow script", 1, "run-0"),
      workflowScript: true,
    };
    const u1Row = makeMessageRow(10, "item-u1", "msg-u1", "user", "First prompt", 10, "run-1");
    const u1Msg = makeMessage("msg-u1", "user", "First prompt (live)", 10, "run-1");
    const u2Row = makeMessageRow(
      30,
      "item-u2",
      "msg-u2",
      "user",
      "Older detached prompt",
      30,
      "run-2",
    );
    const a2Row = makeMessageRow(
      31,
      "item-a2",
      "msg-a2",
      "assistant",
      "Later assistant from run-2",
      55,
      "run-2",
    );
    const rolledBackRow = makeMessageRow(
      32,
      "item-rb",
      "msg-rb",
      "assistant",
      "Rolled-back output",
      32,
      "run-rolled-back",
    );
    const omittedRow = makeMessageRow(
      33,
      "item-omitted",
      "msg-omitted",
      "assistant",
      "",
      33,
      "run-2",
      { textOmitted: true },
    );
    const inheritedRow = makeMessageRow(
      5,
      "item-inherited",
      "msg-inherited",
      "assistant",
      "From fork parent",
      5,
      "run-parent",
      { inherited: true },
    );
    const queuedMsg = makeMessage("msg-queued", "user", "Queued follow-up", 40, "run-queued");

    const projection: OrchestrationV2ThreadProjection = {
      ...v2Projection,
      runs: [
        {
          id: "run-rolled-back" as never,
          threadId: v2ThreadId,
          ordinal: 3,
          providerInstanceId: "codex" as never,
          modelSelection: { instanceId: "codex" as never, model: "gpt-5" },
          providerThreadId: null,
          userMessageId: "msg-u2" as never,
          rootNodeId: "node-rb" as never,
          activeAttemptId: null,
          status: "rolled_back",
          requestedAt: NOW,
          startedAt: NOW,
          completedAt: NOW,
          checkpointId: null,
          contextHandoffId: null,
        },
        {
          id: "run-queued" as never,
          threadId: v2ThreadId,
          ordinal: 4,
          providerInstanceId: "codex" as never,
          modelSelection: { instanceId: "codex" as never, model: "gpt-5" },
          providerThreadId: null,
          userMessageId: queuedMsg.id,
          rootNodeId: "node-run-queued" as never,
          activeAttemptId: null,
          status: "queued",
          requestedAt: queuedMsg.createdAt,
          startedAt: null,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      ],
      messages: [workflowMsg, u1Msg, queuedMsg],
      turnItems: [u1Row.item],
      visibleTurnItems: [u1Row],
    };

    expect(
      mergeRestoredHistoryMessagesIntoProjection(projection, [
        rolledBackRow,
        omittedRow,
        inheritedRow,
        u1Row,
      ]),
    ).toBe(projection);

    const page = [inheritedRow, a2Row, rolledBackRow, omittedRow, u2Row, u1Row];
    const withItems = mergeOlderHistoryIntoProjection(projection, page);
    const merged = mergeRestoredHistoryMessagesIntoProjection(withItems, page);
    expect(merged.messages.map((message) => String(message.id))).toEqual([
      "msg-workflow",
      "msg-u1",
      "msg-u2",
      "msg-a2",
      "msg-queued",
    ]);
    expect(merged.messages[1]).toBe(u1Msg);
    expect(merged.messages.findLast((message) => message.role === "user")?.id).toBe(queuedMsg.id);

    // Even when runs[] omits the queued run and timestamps tie, older restored prompts stay ahead.
    const sameTimestampNoRuns: OrchestrationV2ThreadProjection = {
      ...projection,
      runs: [],
      messages: [
        { ...workflowMsg, createdAt: u2Row.item.updatedAt, updatedAt: u2Row.item.updatedAt },
        u1Msg,
        { ...queuedMsg, createdAt: u2Row.item.updatedAt, updatedAt: u2Row.item.updatedAt },
      ],
    };
    const mergedTied = mergeRestoredHistoryMessagesIntoProjection(
      mergeOlderHistoryIntoProjection(sameTimestampNoRuns, [u2Row]),
      [u2Row],
    );
    expect(mergedTied.messages.map((message) => String(message.id))).toEqual([
      "msg-workflow",
      "msg-u1",
      "msg-u2",
      "msg-queued",
    ]);
  });

  it("linearly merges 1,000 existing and 1,000 restored messages in exact ordinal order", () => {
    const baseMs = DateTime.toEpochMillis(NOW);
    const makeTimestamp = (offsetMs: number) => DateTime.makeUnsafe(baseMs + offsetMs);
    const runId = "run-large" as never;
    const queuedRunId = "run-queued-large" as never;
    const workflowMsg: OrchestrationV2ConversationMessage = {
      id: "msg-workflow" as never,
      threadId: v2ThreadId,
      runId: "run-wf" as never,
      nodeId: null,
      role: "user",
      text: "Workflow start",
      attachments: [],
      streaming: false,
      workflowScript: true,
      createdBy: "user",
      creationSource: "web",
      createdAt: makeTimestamp(0),
      updatedAt: makeTimestamp(0),
    };
    const queuedMsg: OrchestrationV2ConversationMessage = {
      id: "msg-queued" as never,
      threadId: v2ThreadId,
      runId: queuedRunId,
      nodeId: null,
      role: "user",
      text: "Queued end",
      attachments: [],
      streaming: false,
      createdBy: "user",
      creationSource: "web",
      createdAt: makeTimestamp(500),
      updatedAt: makeTimestamp(500),
    };

    const existingMessages: OrchestrationV2ConversationMessage[] = [workflowMsg];
    const existingRows: OrchestrationV2ProjectedTurnItem[] = [];
    const olderRows: OrchestrationV2ProjectedTurnItem[] = [];

    for (let ordinal = 1; ordinal <= 2_000; ordinal += 1) {
      const at = makeTimestamp(ordinal * 10);
      const id = `msg-${String(ordinal).padStart(4, "0")}` as never;
      const itemRow: OrchestrationV2ProjectedTurnItem = {
        position: ordinal,
        visibility: "local",
        sourceThreadId: v2ThreadId,
        sourceItemId: `item-${ordinal}` as never,
        item: {
          ...row(ordinal).item,
          id: `item-${ordinal}` as never,
          runId,
          type: "assistant_message",
          messageId: id,
          text: `Step ${ordinal}`,
          streaming: false,
          ordinal,
          startedAt: at,
          completedAt: at,
          updatedAt: at,
        },
      };
      if (ordinal % 2 === 0) {
        existingRows.push(itemRow);
        existingMessages.push({
          id,
          threadId: v2ThreadId,
          runId,
          nodeId: null,
          role: "assistant",
          text: `Live ${ordinal}`,
          attachments: [],
          streaming: false,
          createdBy: "agent",
          creationSource: "provider",
          createdAt: at,
          updatedAt: at,
        });
      } else {
        olderRows.push(itemRow);
      }
    }
    existingMessages.push(queuedMsg);

    // Feed restored rows in reverse order plus duplicates of existing messages to exercise sorting/deduping.
    const pageRows = [...olderRows].reverse().concat(existingRows.slice(0, 50));
    const projection: OrchestrationV2ThreadProjection = {
      ...v2Projection,
      runs: [
        {
          id: queuedRunId,
          threadId: v2ThreadId,
          ordinal: 2,
          providerInstanceId: v2Projection.thread.providerInstanceId,
          modelSelection: v2Projection.thread.modelSelection,
          providerThreadId: null,
          userMessageId: queuedMsg.id,
          rootNodeId: null,
          activeAttemptId: null,
          status: "queued",
          requestedAt: queuedMsg.createdAt,
          startedAt: null,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      ],
      messages: existingMessages,
      turnItems: existingRows.map((entry) => entry.item),
      visibleTurnItems: existingRows,
    };

    const withItems = mergeOlderHistoryIntoProjection(projection, pageRows);
    const merged = mergeRestoredHistoryMessagesIntoProjection(withItems, pageRows);

    expect(merged.messages).toHaveLength(2_002);
    expect(merged.messages[0]).toBe(workflowMsg);
    expect(merged.messages[2_001]).toBe(queuedMsg);
    for (let ordinal = 1; ordinal <= 2_000; ordinal += 1) {
      const msg = merged.messages[ordinal]!;
      expect(msg.id).toBe(`msg-${String(ordinal).padStart(4, "0")}`);
      if (ordinal % 2 === 0) {
        expect(msg.text).toBe(`Live ${ordinal}`);
        expect(msg).toBe(existingMessages[ordinal / 2]);
      } else {
        expect(msg.text).toBe(`Step ${ordinal}`);
      }
    }
    expect(mergeRestoredHistoryMessagesIntoProjection(merged, pageRows)).toBe(merged);
  });
});
