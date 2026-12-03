import { ThreadImportService } from "../orchestration-v2/ThreadImportService.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import * as HandoffTestkit from "../peer/handoff/ThreadHandoff.testkit.ts";
import { McpSchema, McpServer } from "effect/ai";

import { AssetSigner } from "../assets/AssetSigner.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { ServerConfig } from "../config.ts";
import { ComputerUseService } from "../computerUse/ComputerUseService.ts";
import { DeviceService } from "../device/DeviceService.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { GitManager } from "../git/GitManager.ts";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import { TaskFolders } from "../workspace/TaskFolders.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { PreviewAutomationBroker } from "../mcp/PreviewAutomationBroker.ts";
import {
  CLAUDE_PROVIDER,
  makeClaudeQueryOptions,
} from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ProviderAdapterRegistryV2 } from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { ThreadIssueService } from "../orchestration-v2/ThreadIssueService.ts";
import { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ThreadSearch } from "../orchestration-v2/ThreadSearch.ts";
import { PeerForwarding } from "../peer/PeerForwarding.ts";
import { PeerLinkRequests } from "../peer/PeerLinkRequests.ts";
import { PeerLinks } from "../peer/PeerLinks.ts";
import { RemoteDelegation } from "../peer/RemoteDelegation.ts";
import { PreviewManager } from "../preview/Manager.ts";
import { Workflows } from "../workflows/Workflows.ts";
import { PreviewBrowser } from "../preview/PreviewBrowser.ts";
import { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import { ProjectCloneTracker } from "../project/ProjectCloneTracker.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ProjectSetupScriptRunner } from "../project/ProjectSetupScriptRunner.ts";
import { IssueService } from "../issue/IssueService.ts";
import { PullRequestReviewGuideService } from "../pullRequest/PullRequestReviewGuideService.ts";
import { SubscriptionService } from "../subscriptions/SubscriptionService.ts";
import { MemoryService } from "../memory/MemoryService.ts";
import { PullRequestService } from "../pullRequest/PullRequestService.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { SecretRequests } from "../secrets/SecretRequests.ts";
import { FeedbackStore } from "../feedback/FeedbackStore.ts";
import { AnalyticsService } from "../telemetry/AnalyticsService.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { SourceControlRepositoryService } from "../sourceControl/SourceControlRepositoryService.ts";
import { GitVcsDriver } from "../vcs/GitVcsDriver.ts";
import { TraceDiagnostics } from "../diagnostics/TraceDiagnostics.ts";
import { WorktreeInventory } from "../workspace/WorktreeInventory.ts";
import { VcsStatusBroadcaster } from "../vcs/VcsStatusBroadcaster.ts";
import { buildCodexAdditionalContext } from "./CodexDeveloperInstructions.ts";
import { DocumentText } from "./DocumentText.ts";
import { EnvironmentThemeService } from "../environmentTheme.ts";
import { ProviderRegistry } from "./ProviderRegistry.ts";
import budget from "./agentContextBudget.json" with { type: "json" };

// Registration only stores tool definitions, so the handlers' services are never called.
const toolHandlerServices = Layer.mergeAll(
  Layer.mock(AnalyticsService)({}),
  Layer.mock(AssetSigner)({}),
  Layer.mock(ComputerUseService)({ available: false }),
  Layer.mock(DeviceService)({}),
  Layer.mock(DocumentText)({}),
  Layer.mock(EnvironmentThemeService)({}),
  Layer.mock(GitVcsDriver)({}),
  Layer.mock(GitWorkflowService)({}),
  Layer.mock(TaskFolders)({}),
  Layer.mock(TraceDiagnostics)({}),
  Layer.mock(WorktreeInventory)({}),
  Layer.mock(IssueService)({}),
  Layer.mock(ManagedProjectFolders)({ namedProjectsRoot: "" }),
  Layer.mock(McpProviderSessions)({}),
  Layer.mock(OrchestratorV2)({}),
  Layer.mock(PeerForwarding)({}),
  Layer.mock(PeerLinkRequests)({}),
  Layer.mock(PeerLinks)({}),
  Layer.mock(PreviewAutomationBroker)({}),
  Layer.mock(PreviewBrowser)({}),
  Layer.mock(PreviewManager)({}),
  Layer.mock(Workflows)({}),
  Layer.mock(ProjectCloneTracker)({}),
  Layer.mock(ProjectService)({}),
  Layer.mock(ProjectSetupScriptRunner)({}),
  Layer.mock(ProviderAdapterRegistryV2)({}),
  Layer.mock(ProviderRegistry)({}),
  Layer.mock(PullRequestReviewGuideService)({}),
  Layer.mock(SubscriptionService)({}),
  Layer.mock(MemoryService)({}),
  Layer.mock(PullRequestService)({}),
  Layer.mock(GitManager)({}),
  Layer.mock(RemoteDelegation)({}),
  Layer.mock(ScheduledTaskService)({}),
  Layer.mock(SecretRequests)({}),
  ManagedPolicy.layerTest(),
  Layer.mock(FeedbackStore)({}),
  NodeSqliteClient.layer({ filename: ":memory:" }),
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-agent-context-budget-" }),
  Layer.mock(ServerEnvironment)({}),
  Layer.mock(ServerSecretStore)({}),
  Layer.mock(ServerSettingsService)({}),
  Layer.mock(SourceControlRepositoryService)({}),
  Layer.mock(ThreadIssueService)({}),
  Layer.mock(ThreadLaunchService)({}),
  Layer.mock(ThreadImportService)({}),
  HandoffTestkit.layerUnused,
  Layer.mock(ThreadManagementService)({}),
  Layer.mock(ThreadSearch)({}),
  Layer.mock(VcsStatusBroadcaster)({}),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const utf8Bytes = (text: string) => Buffer.byteLength(text, "utf8");

const claudeSystemAppend = () => {
  const { systemPrompt } = makeClaudeQueryOptions({
    modelSelection: {
      instanceId: ProviderInstanceId.make(CLAUDE_PROVIDER),
      model: "claude-opus-5-5",
    },
    nativeThreadId: "context-budget",
    resume: false,
    cwd: null,
    mcpServers: { "t3-code": { type: "http", url: "http://127.0.0.1/mcp" } },
  });
  return typeof systemPrompt === "object" && "append" in systemPrompt ? systemPrompt.append : "";
};

const codexAdditionalContext = () =>
  Object.values(
    buildCodexAdditionalContext(
      { model: "gpt-6.1-sol", modelName: "GPT-6.1 Sol", reasoningEffort: "high" },
      { browser: true, device: true },
    ),
  )
    .map((entry) => entry.value)
    .join("");

const layerAdvertisedTools = McpHttpServer.layerTools.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(toolHandlerServices),
);

// Claude Code loads these tools up front instead of behind ToolSearch, outside this budget.
it.effect("only request_secret and send_to_user ask Claude Code to load them up front", () =>
  Effect.gen(function* () {
    const mcp = yield* McpServer.McpServer;
    const alwaysLoad = mcp.tools
      .filter(({ tool }) => tool._meta?.["anthropic/alwaysLoad"] !== undefined)
      .map(({ tool }) => [tool.name, tool._meta]);
    expect(alwaysLoad).toEqual([
      ["request_secret", { "anthropic/alwaysLoad": true }],
      ["send_to_user", { "anthropic/alwaysLoad": true }],
    ]);
  }).pipe(Effect.provide(layerAdvertisedTools)),
);

// What a thread's tool list holds in each situation. The first is an ordinary thread with the
// agent browser, devices and a forge; the others take one thing away. The list is what a client
// that loads every tool up front puts in the model's context, so deferring clients cost less.
const threadScope = (
  overrides: Partial<Omit<McpInvocationContext.McpInvocationScope, "capabilities">> & {
    readonly subagent?: boolean;
    readonly capabilities?: ReadonlyArray<McpInvocationContext.McpCapability>;
  } = {},
): McpInvocationContext.McpInvocationScope => {
  const { subagent, capabilities, ...scope } = overrides;
  return {
    environmentId: EnvironmentId.make("environment-budget"),
    requestNamespace: "provider-session-budget",
    thread: {
      threadId: ThreadId.make("thread-budget"),
      providerSessionId: "provider-session-budget",
      providerInstanceId: ProviderInstanceId.make("codex"),
      ...(subagent === true ? { subagent: true } : {}),
    },
    client: undefined,
    capabilities: new Set(
      capabilities ?? [
        "preview",
        "orchestration",
        "worktree",
        "device",
        "pull-requests",
        "issues",
        "background-wait",
      ],
    ),
    issuedAt: 1,
    // Linked environments, agent feedback and workflows are betas that start off.
    linkedEnvironments: false,
    agentFeedback: "off",
    workflows: false,
    forge: true,
    ...scope,
  };
};

const modelFacingTools = (tools: ReadonlyArray<{ readonly tool: McpSchema.Tool }>) =>
  utf8Bytes(
    JSON.stringify(
      // The model sees these fields. outputSchema and annotations are protocol metadata.
      tools.map(({ tool }) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    ),
  );

// CI rejects a PR that raises any value above main's agentContextBudget.json, so growth
// needs the agent-context-increase label. Lower the values when the text shrinks.
it.effect("agent context matches the committed budget", () =>
  Effect.gen(function* () {
    const mcp = yield* McpServer.McpServer;
    // Exactly what /mcp lists to a thread: each tool's predicate reads the request's scope.
    const listedTo = (scope: McpInvocationContext.McpInvocationScope) =>
      Effect.sync(() =>
        mcp.tools.filter(({ annotations }) => {
          const enabledWhen = Context.getOrUndefined(annotations, McpSchema.EnabledWhen);
          return (
            enabledWhen === undefined || enabledWhen({ protocolVersion: "", capabilities: {} })
          );
        }),
      ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, scope));
    const measured = {
      claudeSystemAppendBytes: utf8Bytes(claudeSystemAppend()),
      codexAdditionalContextBytes: utf8Bytes(codexAdditionalContext()),
      // Every tool the server registers, whoever would see it.
      mcpToolListJsonBytes: modelFacingTools(mcp.tools),
      mcpToolListJsonBytesNormalThread: modelFacingTools(yield* listedTo(threadScope())),
      mcpToolListJsonBytesDelegatedChild: modelFacingTools(
        yield* listedTo(threadScope({ subagent: true })),
      ),
      mcpToolListJsonBytesNoBrowserOrDevices: modelFacingTools(
        yield* listedTo(
          threadScope({
            capabilities: [
              "orchestration",
              "worktree",
              "pull-requests",
              "issues",
              "background-wait",
            ],
          }),
        ),
      ),
      // `forge` is the only forge switch: a project on no forge T3 reads loses the PR and CI tools.
      mcpToolListJsonBytesNoForge: modelFacingTools(yield* listedTo(threadScope({ forge: false }))),
    };

    expect(
      measured,
      "Set agentContextBudget.json to the measured values. Before you cut text to fit, run the evals that cover it (evals/README.md).",
    ).toEqual(budget);
    // A scenario that saves nothing means its scope stopped hiding what it should.
    for (const scenario of [
      measured.mcpToolListJsonBytesDelegatedChild,
      measured.mcpToolListJsonBytesNoBrowserOrDevices,
      measured.mcpToolListJsonBytesNoForge,
    ]) {
      expect(scenario).toBeLessThan(measured.mcpToolListJsonBytesNormalThread);
    }
    expect(measured.mcpToolListJsonBytesNormalThread).toBeLessThan(measured.mcpToolListJsonBytes);
  }).pipe(Effect.provide(layerAdvertisedTools)),
);
