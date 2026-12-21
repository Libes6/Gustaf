import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  isManagedSettingPath,
  isMcpCodeModeActive,
  McpServerId,
  type McpServerStatus,
  supportsMcpCodeMode,
} from "@t3tools/contracts";
import {
  catalogEntryToMcpServerConfig,
  MCP_CATALOG,
  type McpCatalogEntry,
} from "@t3tools/shared/mcpCatalog";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { mobileMcp } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { AppTextInput, AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  mcpCodeModePatch,
  mcpEnabledPatch,
  mcpServerAddress,
  mcpServerAgents,
  mcpServerCodeModeLabel,
} from "./mcp-settings";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import { resolveMobileSettingsTargets } from "./settings-scoped-server";
import { useSettingsWriter } from "./useSettingsWriter";

export function SettingsMcpRouteScreen() {
  const gt = useGT();
  const menu = useSettingsEnvironmentMenu();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen title={gt("MCP servers")} menus={[menu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text className="text-sm text-foreground-muted">
          <T>
            These switches apply to the whole environment. Install remote servers from the
            marketplace below, or edit custom configs on web or desktop.
          </T>
        </Text>
        {selectedTargets.length === 0 ? (
          <Text className="text-foreground-muted">
            <T>Select a connected environment.</T>
          </Text>
        ) : (
          selectedTargets.map((environment) => (
            <View key={environment.environmentId} className="gap-6">
              <EnvironmentMcpServers environment={environment} />
              <EnvironmentMcpMarketplace environment={environment} />
            </View>
          ))
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function EnvironmentMcpServers({ environment }: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const messages = useMessages();
  const settingsScope = useEnvironmentScope(environment.environmentId, AuthSettingsWriteScope);
  const providersScope = useEnvironmentScope(environment.environmentId, AuthProvidersManageScope);
  const terminalScope = useEnvironmentScope(environment.environmentId, AuthTerminalOperateScope);
  const canWrite = settingsScope && providersScope;
  const policy = environment.serverConfig.managedPolicy;
  const localAllowed = policy?.limits?.localMcpServers !== false;
  const writeSettings = useSettingsWriter();
  const [pending, setPending] = useState(false);
  const writing = useRef(false);
  const servers = Object.entries(environment.serverConfig.settings.mcpServers);
  const hasNotice = !canWrite || !terminalScope || !localAllowed;

  return (
    <SettingsSection title={environment.label}>
      {!canWrite ? (
        <Text className="p-4 text-sm text-foreground-muted">
          <T>Changing MCP servers requires settings and provider management permissions.</T>
        </Text>
      ) : null}
      {!terminalScope ? (
        <Text className="p-4 text-sm text-foreground-muted">
          <T>Changing local MCP servers also requires terminal access.</T>
        </Text>
      ) : null}
      {!localAllowed ? (
        <Text className="p-4 text-sm text-foreground-muted">
          <T>Your organization does not allow local MCP servers.</T>
        </Text>
      ) : null}
      {servers.length === 0 ? (
        <Text
          className={cn("p-4 text-foreground-muted", hasNotice && "border-t border-border-subtle")}
        >
          <T>No MCP servers configured.</T>
        </Text>
      ) : null}
      {servers.map(([key, server], index) => {
        const id = McpServerId.make(key);
        const local = server.transport.type === "stdio";
        const locked = isManagedSettingPath(policy, `mcpServers.${id}`);
        const codeModeSupported = supportsMcpCodeMode(server);
        const codeModeOn = isMcpCodeModeActive(server);
        return (
          <View
            key={id}
            className={index > 0 || hasNotice ? "border-t border-border-subtle" : undefined}
          >
            <SettingsSwitchRow
              label={server.name ?? id}
              subtitle={[
                local ? gt("Local (stdio)") : gt("Remote (HTTP)"),
                mcpServerAddress(server),
                mcpServerAgents(server, messages),
                mcpServerCodeModeLabel(server, messages),
                locked ? gt("Managed by your organization") : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              value={server.enabled}
              disabled={
                pending || !canWrite || locked || (local && (!localAllowed || !terminalScope))
              }
              onValueChange={(enabled) => {
                if (
                  writing.current ||
                  !readEnvironmentScope(environment.environmentId, AuthSettingsWriteScope) ||
                  !readEnvironmentScope(environment.environmentId, AuthProvidersManageScope) ||
                  (local &&
                    !readEnvironmentScope(environment.environmentId, AuthTerminalOperateScope))
                )
                  return;
                writing.current = true;
                setPending(true);
                void writeSettings(resolveMobileSettingsTargets([environment], null), [
                  {
                    environmentId: environment.environmentId,
                    patch: mcpEnabledPatch(id, server, enabled),
                  },
                ]).finally(() => {
                  writing.current = false;
                  setPending(false);
                });
              }}
            />
            {!local && server.enabled && canWrite ? (
              <RemoteSignIn
                key={mcpServerAddress(server)}
                id={id}
                environmentId={environment.environmentId}
              />
            ) : null}
            {codeModeSupported ? (
              <View className="border-t border-border-subtle pl-4">
                <SettingsSwitchRow
                  label={gt("Code Mode (read-only)")}
                  subtitle={gt(
                    "Route GitHub MCP through Gustaf's mcp_discover and mcp_execute instead of passing it directly to the agent.",
                  )}
                  value={codeModeOn}
                  disabled={pending || !canWrite || locked}
                  onValueChange={(nextCodeMode) => {
                    if (
                      writing.current ||
                      !readEnvironmentScope(environment.environmentId, AuthSettingsWriteScope) ||
                      !readEnvironmentScope(environment.environmentId, AuthProvidersManageScope)
                    )
                      return;
                    writing.current = true;
                    setPending(true);
                    void writeSettings(resolveMobileSettingsTargets([environment], null), [
                      {
                        environmentId: environment.environmentId,
                        patch: mcpCodeModePatch(id, server, nextCodeMode),
                      },
                    ]).finally(() => {
                      writing.current = false;
                      setPending(false);
                    });
                  }}
                />
              </View>
            ) : null}
          </View>
        );
      })}
    </SettingsSection>
  );
}

const REMOTE_MARKETPLACE_ENTRIES: ReadonlyArray<McpCatalogEntry> = MCP_CATALOG.filter(
  (entry) => entry.transport.type === "http" && entry.requiredSecrets.length === 0,
);

function isCatalogEntryInstalled(
  installed: Readonly<
    Record<string, { readonly transport: { readonly type: string; readonly url?: string } }>
  >,
  entry: McpCatalogEntry,
): boolean {
  if (Object.hasOwn(installed, entry.id)) return true;
  if (entry.transport.type !== "http") return false;
  const targetUrl = entry.transport.url.trim().replace(/\/+$/, "").toLowerCase();
  return Object.values(installed).some(
    (config) =>
      config.transport.type === "http" &&
      config.transport.url?.trim().replace(/\/+$/, "").toLowerCase() === targetUrl,
  );
}

function EnvironmentMcpMarketplace({ environment }: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const locale = useLocale();
  const settingsScope = useEnvironmentScope(environment.environmentId, AuthSettingsWriteScope);
  const providersScope = useEnvironmentScope(environment.environmentId, AuthProvidersManageScope);
  const canWrite = settingsScope && providersScope;
  const writeSettings = useSettingsWriter();
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const writing = useRef(false);
  const installed = environment.serverConfig.settings.mcpServers;
  const visibleEntries = expanded
    ? REMOTE_MARKETPLACE_ENTRIES
    : REMOTE_MARKETPLACE_ENTRIES.slice(0, 6);
  const useRuDescription = locale.toLowerCase().startsWith("ru");

  return (
    <SettingsSection
      title={gt("MCP Marketplace · {environment}", { environment: environment.label })}
    >
      {visibleEntries.map((entry, index) => {
        const alreadyInstalled = isCatalogEntryInstalled(installed, entry);
        const isInstalling = installingId === entry.id;
        return (
          <View
            key={entry.id}
            className={cn(
              "flex-row items-center justify-between gap-3 px-4 py-3",
              index > 0 && "border-t border-border-subtle",
            )}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-sm font-t3-medium text-foreground">{entry.name}</Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                {useRuDescription ? entry.descriptionRu : entry.descriptionEn}
              </Text>
            </View>
            <Button
              size="compact"
              tone={alreadyInstalled ? "secondary" : "primary"}
              label={alreadyInstalled ? gt("Installed") : gt("Install")}
              loading={isInstalling}
              disabled={!canWrite || alreadyInstalled || installingId !== null}
              onPress={() => {
                if (
                  writing.current ||
                  !readEnvironmentScope(environment.environmentId, AuthSettingsWriteScope) ||
                  !readEnvironmentScope(environment.environmentId, AuthProvidersManageScope)
                )
                  return;
                writing.current = true;
                setInstallingId(entry.id);
                const config = catalogEntryToMcpServerConfig(entry);
                void writeSettings(resolveMobileSettingsTargets([environment], null), [
                  {
                    environmentId: environment.environmentId,
                    patch: { mcpServers: { [entry.id]: config } },
                  },
                ]).finally(() => {
                  writing.current = false;
                  setInstallingId(null);
                });
              }}
            />
          </View>
        );
      })}
      {REMOTE_MARKETPLACE_ENTRIES.length > 6 ? (
        <View className="border-t border-border-subtle px-4 py-2.5">
          <Button
            size="compact"
            tone="text"
            label={expanded ? gt("Show fewer") : gt("Show all remote servers")}
            onPress={() => setExpanded((current) => !current)}
          />
        </View>
      ) : null}
    </SettingsSection>
  );
}

function RemoteSignIn({
  id,
  environmentId,
}: {
  id: McpServerId;
  environmentId: SettingsTarget["environmentId"];
}) {
  const gt = useGT();
  const check = useAtomCommand(mobileMcp.mcpServerStatus, { reportFailure: true });
  const start = useAtomCommand(mobileMcp.signInMcpServer, { reportFailure: true });
  const finish = useAtomCommand(mobileMcp.submitMcpServerSignInCallback, { reportFailure: true });
  const logout = useAtomCommand(mobileMcp.signOutMcpServer, { reportFailure: true });
  const [status, setStatus] = useState<McpServerStatus>();
  const [url, setUrl] = useState("");
  const [callback, setCallback] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  function run(action: "check" | "start" | "finish" | "logout") {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    return perform(action)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  }
  async function perform(action: "check" | "start" | "finish" | "logout") {
    if (action === "start") {
      const result = await start({ environmentId, input: { id } });
      if (result._tag === "Success") {
        setUrl(result.value.authUrl);
        await tryOpenExternalUrl(result.value.authUrl, "provider-auth");
      } else setFailed(true);
      return;
    }
    if (action === "finish" || action === "logout") {
      const result =
        action === "logout"
          ? await logout({ environmentId, input: { id } })
          : await finish({ environmentId, input: { callbackUrl: callback.trim() } });
      if (result._tag !== "Success") {
        setFailed(true);
        return;
      }
      setCallback("");
      setUrl("");
      setStatus(undefined);
    }
    const result = await check({ environmentId, input: { refresh: [id] } });
    if (result._tag === "Success") setStatus(result.value.servers.find((entry) => entry.id === id));
    else setFailed(true);
  }
  const labels = {
    connected: gt("Connected"),
    "needs-auth": gt("Sign-in required"),
    failed: gt("Connection failed"),
    pending: gt("Connecting…"),
    disabled: gt("Disabled"),
  };
  return (
    <View className="gap-2 px-4 pb-3">
      {failed ? (
        <Text className="text-sm text-foreground-muted">{labels.failed}</Text>
      ) : status ? (
        <Text className="text-sm text-foreground-muted">{labels[status.status]}</Text>
      ) : null}
      <Button
        tone="secondary"
        disabled={busy}
        label={gt("Check connection")}
        onPress={() => void run("check")}
      />
      {status?.signedIn ? (
        <Button
          tone="secondary"
          disabled={busy}
          label={gt("Sign out")}
          onPress={() => void run("logout")}
        />
      ) : null}
      {url ? (
        <>
          <Button
            tone="secondary"
            label={gt("Open sign-in page")}
            onPress={() => void tryOpenExternalUrl(url, "provider-auth")}
          />
          <AppTextInput
            className="rounded-xl border border-border px-3 py-2 text-foreground"
            autoCorrect={false}
            autoCapitalize="none"
            value={callback}
            onChangeText={setCallback}
            placeholder={gt("Paste the redirect URL")}
          />
          <Button
            label={gt("Finish sign-in")}
            disabled={busy || !callback.trim()}
            onPress={() => void run("finish")}
          />
          <Button
            tone="secondary"
            label={gt("Cancel")}
            disabled={busy}
            onPress={() => {
              setUrl("");
              setCallback("");
            }}
          />
        </>
      ) : status?.status === "needs-auth" ? (
        <Button disabled={busy} label={gt("Sign in")} onPress={() => void run("start")} />
      ) : null}
    </View>
  );
}
