import "~/index.css";

import {
  EnvironmentId,
  McpServerId,
  ProviderInstanceId,
  ThreadId,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  canOperate: true,
  shell: null as unknown,
  tools: null as unknown,
  run: vi.fn(),
}));

vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadShell: (() => state.shell) as never,
}));
vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: (() => state.canOperate) as never,
}));
vi.mock(import("~/state/server"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      toolsList: (() => Atom.make(state.tools as AsyncResult.AsyncResult<never, never>)) as never,
    },
  };
});
vi.mock(import("~/state/use-orchestration-command"), () => ({
  useOrchestrationCommand: (() => state.run) as never,
}));

import { render } from "../../../test/render";
import { ThreadToolsPanel } from "./ThreadToolsPanel";

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");

function server(id: string, name: string, settingsEnabled: boolean, enabled = settingsEnabled) {
  return { id: McpServerId.make(id), name, summary: `npx ${id}`, settingsEnabled, enabled };
}

function skill(name: string, settingsEnabled: boolean) {
  return {
    name,
    description: `${name} skill`,
    providers: [ProviderInstanceId.make("claudeAgent")],
    settingsEnabled,
    enabled: settingsEnabled,
  };
}

function setup(input: {
  overrides?: ThreadToolOverrides;
  status?: string;
  servers?: ReturnType<typeof server>[];
  skills?: ReadonlyArray<ReturnType<typeof skill>>;
  canOperate?: boolean;
  error?: boolean;
}) {
  state.canOperate = input.canOperate ?? true;
  state.shell = {
    source: {
      status: input.status ?? "idle",
      pendingRuntimeRequest: null,
      ...(input.overrides ? { toolOverrides: input.overrides } : {}),
    },
  };
  state.tools = input.error
    ? AsyncResult.fail(new Error("unknown method"))
    : AsyncResult.success({
        mcpServers: input.servers ?? [
          server("github", "GitHub", true),
          server("linear", "Linear", false),
        ],
        skills: input.skills ?? [],
      });
  state.run.mockReset();
  state.run.mockResolvedValue(AsyncResult.success(undefined));
  return <ThreadToolsPanel environmentId={environmentId} threadId={threadId} />;
}

it("shows each server with the thread's effective state and writes a minimal override map", async () => {
  await using screen = await render(setup({ overrides: { mcpServers: { linear: true } } }));
  const github = screen.getByRole("switch", { name: "GitHub MCP server" });
  const linear = screen.getByRole("switch", { name: "Linear MCP server" });
  await expect.element(github).toBeChecked();
  await expect.element(linear).toBeChecked();
  await expect.element(screen.getByText("Changes apply from the next turn.")).toBeVisible();

  await userEvent.click(github);
  expect(state.run).toHaveBeenLastCalledWith({
    environmentId,
    input: { threadId, toolOverrides: { mcpServers: { linear: true, github: false } } },
  });

  await userEvent.click(linear);
  expect(state.run).toHaveBeenLastCalledWith({
    environmentId,
    input: { threadId, toolOverrides: {} },
  });
});

it("locks the switches with a reason while the thread is working", async () => {
  await using screen = await render(setup({ status: "running" }));
  await expect.element(screen.getByRole("switch", { name: "GitHub MCP server" })).toBeDisabled();
  await expect
    .element(screen.getByText("Finish or stop the current work to change tools."))
    .toBeVisible();
});

it("locks the switches without permission to operate threads", async () => {
  await using screen = await render(setup({ canOperate: false }));
  await expect.element(screen.getByRole("switch", { name: "GitHub MCP server" })).toBeDisabled();
  await expect
    .element(screen.getByText("This connection cannot change this thread's tools."))
    .toBeVisible();
});

it("renders nothing without servers or when the server cannot list tools", async () => {
  await using empty = await render(setup({ servers: [] }));
  expect(empty.container.textContent).toBe("");
  await using unsupported = await render(setup({ error: true }));
  expect(unsupported.container.textContent).toBe("");
});

it("switches a skill next to the servers and keeps the servers' switches", async () => {
  await using screen = await render(
    setup({
      overrides: { mcpServers: { linear: true } },
      skills: [skill("review", true), skill("deploy", false)],
    }),
  );
  const review = screen.getByRole("switch", { name: "review skill" });
  await expect.element(review).toBeChecked();
  await expect.element(screen.getByRole("switch", { name: "deploy skill" })).not.toBeChecked();

  await userEvent.click(review);
  expect(state.run).toHaveBeenLastCalledWith({
    environmentId,
    input: {
      threadId,
      toolOverrides: { mcpServers: { linear: true }, skills: { review: false } },
    },
  });
});

it("shows the section when only skills exist", async () => {
  await using screen = await render(setup({ servers: [], skills: [skill("review", true)] }));
  await expect.element(screen.getByRole("switch", { name: "review skill" })).toBeVisible();
});
