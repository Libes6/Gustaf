import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type AgentToolsMcpServer,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  effectiveMcpServerEnabled,
  threadToolSwitchesLocked,
  withMcpServerSwitch,
} from "@t3tools/shared/agentTools";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

type ToolsTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/** The MCP servers this thread's next session gets, each with its own switch. */
export function ThreadToolsSheet({ route }: StaticScreenProps<ToolsTarget>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const shell = useThreadShell(scopeThreadRef(environmentId, threadId));
  // A server without the method fails here; the sheet then says tools are unavailable.
  const tools = useEnvironmentQuery(
    serverEnvironment.toolsList({ environmentId, input: { threadId } }),
  );
  const setToolOverrides = useAtomCommand(threadEnvironment.setToolOverrides, {
    reportFailure: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => navigation.goBack();

  const servers = tools.data?.mcpServers ?? [];
  const overrides = shell?.source.toolOverrides;
  const locked = shell === null || threadToolSwitchesLocked(shell.source);
  const note = !canOperate
    ? gt("This connection cannot change this thread's tools.")
    : locked
      ? gt("Finish or stop the current work to change tools.")
      : gt("Changes apply from the next turn.");

  const toggle = async (server: AgentToolsMcpServer, enabled: boolean) => {
    if (saving || locked || !canOperate) return;
    void Haptics.selectionAsync();
    setSaving(true);
    setError(null);
    const result = await setToolOverrides({
      environmentId,
      input: {
        threadId,
        toolOverrides: withMcpServerSwitch({ current: overrides, server, enabled }),
      },
    });
    setSaving(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt("The thread's tools were not changed."),
      );
    }
  };

  const content = (
    <ScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="px-4 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      {shell === null || tools.error !== null || (tools.data !== null && servers.length === 0) ? (
        <Text className="px-1 pt-2 text-sm text-foreground-muted">
          {gt("There are no tools to switch for this thread.")}
        </Text>
      ) : tools.data === null ? (
        <Text className="px-1 pt-2 text-sm text-foreground-muted">{gt("Loading tools…")}</Text>
      ) : (
        <>
          <View className="overflow-hidden rounded-2xl bg-grouped-card">
            {servers.map((server, index) => (
              <View
                key={server.id}
                className={cn(
                  "min-h-14 flex-row items-center gap-3 bg-grouped-card px-4 py-2",
                  index < servers.length - 1 && "border-b border-border-subtle",
                )}
              >
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-t3-medium text-foreground" numberOfLines={1}>
                    {server.name}
                  </Text>
                  {server.summary ? (
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {server.summary}
                    </Text>
                  ) : null}
                </View>
                <ThemedSwitch
                  accessibilityLabel={gt("{name} MCP server", { name: server.name })}
                  disabled={saving || locked || !canOperate}
                  value={effectiveMcpServerEnabled(server.settingsEnabled, server.id, overrides)}
                  onValueChange={(enabled) => void toggle(server, enabled)}
                />
              </View>
            ))}
          </View>
          <Text className="px-5 pt-2 text-xs text-foreground-muted">{note}</Text>
          {error === null ? null : (
            <Text accessibilityRole="alert" className="px-5 pt-3 text-sm text-danger-foreground">
              {error}
            </Text>
          )}
        </>
      )}
    </ScrollView>
  );

  if (Platform.OS === "ios") {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader presentation="native" title={gt("Tools")} onClose={close} />
        {content}
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-header">
      <NativeStackScreenOptions options={{ sheetCornerRadius: 28 }} />
      <AppBar sheet title={gt("Tools")} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}
