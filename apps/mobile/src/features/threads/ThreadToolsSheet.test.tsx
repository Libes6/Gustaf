import { EnvironmentId, McpServerId, ThreadId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Slot, state } = vi.hoisted(() => ({
  Slot: ({ children }: { children?: ReactNode }) => children,
  state: {
    canOperate: true,
    shell: null as unknown,
    tools: { data: null, error: null } as { data: unknown; error: string | null },
    run: vi.fn(),
  },
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, ScrollView: Slot, View: Slot }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ goBack: () => {} }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
vi.mock("../../state/entities", () => ({ useThreadShell: () => state.shell }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => state.tools }));
vi.mock("../../state/server", () => ({ serverEnvironment: { toolsList: () => ({}) } }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.canOperate }));
vi.mock("../../state/threads", () => ({ threadEnvironment: { setToolOverrides: {} } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.run }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Slot }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Slot }));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: (props: {
    accessibilityLabel: string;
    disabled: boolean;
    value: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <input
      type="checkbox"
      role="switch"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      checked={props.value}
      onChange={(event) => props.onValueChange(event.target.checked)}
    />
  ),
}));

import { ThreadToolsSheet } from "./ThreadToolsSheet";

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");

function server(id: string, name: string, settingsEnabled: boolean) {
  return {
    id: McpServerId.make(id),
    name,
    summary: `npx ${id}`,
    settingsEnabled,
    enabled: settingsEnabled,
  };
}

async function renderSheet(input: {
  readonly status?: string;
  readonly canOperate?: boolean;
  readonly overrides?: object;
  readonly tools?: { data: unknown; error: string | null };
}) {
  state.canOperate = input.canOperate ?? true;
  state.shell = {
    source: {
      status: input.status ?? "idle",
      pendingRuntimeRequest: null,
      ...(input.overrides ? { toolOverrides: input.overrides } : {}),
    },
  };
  state.tools = input.tools ?? {
    data: { mcpServers: [server("github", "GitHub", true), server("linear", "Linear", false)] },
    error: null,
  };
  state.run.mockReset();
  state.run.mockResolvedValue({ _tag: "Success" });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(() =>
    root.render(<ThreadToolsSheet route={{ params: { environmentId, threadId } }} />),
  );
  return {
    container,
    switchFor: (name: string) =>
      container.querySelector<HTMLInputElement>(`[aria-label="${name} MCP server"]`)!,
    dispose: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("shows the effective state and writes the minimal override map", async () => {
  const sheet = await renderSheet({ overrides: { mcpServers: { linear: true } } });
  expect(sheet.switchFor("GitHub").checked).toBe(true);
  expect(sheet.switchFor("Linear").checked).toBe(true);
  expect(sheet.container.textContent).toContain("Changes apply from the next turn.");

  await act(async () => sheet.switchFor("GitHub").click());
  expect(state.run).toHaveBeenLastCalledWith({
    environmentId,
    input: { threadId, toolOverrides: { mcpServers: { linear: true, github: false } } },
  });

  await act(async () => sheet.switchFor("Linear").click());
  expect(state.run).toHaveBeenLastCalledWith({
    environmentId,
    input: { threadId, toolOverrides: {} },
  });
  sheet.dispose();
});

it("locks the switches with a reason while the thread is working or without permission", async () => {
  const working = await renderSheet({ status: "running" });
  expect(working.switchFor("GitHub").disabled).toBe(true);
  expect(working.container.textContent).toContain(
    "Finish or stop the current work to change tools.",
  );
  working.dispose();

  const denied = await renderSheet({ canOperate: false });
  expect(denied.switchFor("GitHub").disabled).toBe(true);
  expect(denied.container.textContent).toContain(
    "This connection cannot change this thread's tools.",
  );
  denied.dispose();
});

it("offers no switches when the environment cannot list tools or has none", async () => {
  for (const tools of [
    { data: null, error: "unknown method" },
    { data: { mcpServers: [] }, error: null },
  ]) {
    const sheet = await renderSheet({ tools });
    expect(sheet.container.querySelector("input")).toBeNull();
    expect(sheet.container.textContent).toContain("There are no tools to switch for this thread.");
    sheet.dispose();
  }
});

it("switches a skill in the same list and keeps the server switches", async () => {
  const sheet = await renderSheet({
    overrides: { mcpServers: { linear: true } },
    tools: {
      data: {
        mcpServers: [server("github", "GitHub", true)],
        skills: [
          {
            name: "review",
            providers: [],
            settingsEnabled: true,
            enabled: true,
          },
        ],
      },
      error: null,
    },
  });
  const review = sheet.container.querySelector<HTMLInputElement>('[aria-label="review skill"]')!;
  expect(review.checked).toBe(true);

  await act(async () => review.click());
  expect(state.run).toHaveBeenLastCalledWith({
    environmentId,
    input: {
      threadId,
      toolOverrides: { mcpServers: { linear: true }, skills: { review: false } },
    },
  });
  sheet.dispose();
});
