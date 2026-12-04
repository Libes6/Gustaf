import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type AgentToolsMcpServer,
  type AgentToolsSkill,
  type EnvironmentId,
  type ThreadId,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import {
  effectiveMcpServerEnabled,
  effectiveSkillEnabled,
  threadToolSwitchesLocked,
  withMcpServerSwitch,
  withSkillSwitch,
} from "@t3tools/shared/agentTools";
import { useGT, useMessages } from "gt-react";
import { BookOpenIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
} from "./threadDetailsPanelStyles";

/** MCP servers and skills this thread's next session gets, each with its own switch. Hidden while none exist. */
export function ThreadToolsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const m = useMessages();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const shell = useThreadShell(scopeThreadRef(props.environmentId, props.threadId));
  // A server without the method fails here, and the section stays out of the card.
  const toolsQuery = useEnvironmentQuery(
    serverEnvironment.toolsList({
      environmentId: props.environmentId,
      input: { threadId: props.threadId },
    }),
    m,
  );
  const setToolOverrides = useOrchestrationCommand(threadEnvironment.setToolOverrides, {
    reportFailure: false,
  });
  const [saving, setSaving] = useState(false);

  const servers = toolsQuery.data?.mcpServers ?? [];
  const skills = toolsQuery.data?.skills ?? [];
  if (shell === null || toolsQuery.error !== null || servers.length + skills.length === 0) {
    return null;
  }

  const overrides = shell.source.toolOverrides;
  const locked = threadToolSwitchesLocked(shell.source);
  const note = !canOperate
    ? gt("This connection cannot change this thread's tools.")
    : locked
      ? gt("Finish or stop the current work to change tools.")
      : gt("Changes apply from the next turn.");

  const save = async (toolOverrides: ThreadToolOverrides) => {
    if (saving || locked || !canOperate) return;
    setSaving(true);
    const result = await setToolOverrides({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, toolOverrides },
    });
    setSaving(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not change tools"),
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            gt("The thread's tools were not changed."),
        }),
      );
    }
  };
  const toggle = (server: AgentToolsMcpServer, enabled: boolean) =>
    save(withMcpServerSwitch({ current: overrides, server, enabled }));
  const toggleSkill = (skill: AgentToolsSkill, enabled: boolean) =>
    save(withSkillSwitch({ current: overrides, skill, enabled }));

  return (
    <ThreadDetailsSection
      headingId="thread-details-tools-heading"
      title={gt("Tools")}
      data-thread-tools-panel
    >
      <ul className="m-0 max-h-[13.5rem] list-none overflow-y-auto p-0">
        {servers.map((server) => (
          <li
            key={server.id}
            className={cn(
              "flex items-center rounded-lg py-1.5",
              THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
            )}
          >
            <WrenchIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-foreground/80">
                {server.name}
              </span>
              {server.summary ? (
                <span className="block truncate text-2xs text-muted-foreground">
                  {server.summary}
                </span>
              ) : null}
            </span>
            <Switch
              checked={effectiveMcpServerEnabled(server.settingsEnabled, server.id, overrides)}
              disabled={saving || locked || !canOperate}
              aria-label={gt("{name} MCP server", { name: server.name })}
              onCheckedChange={(enabled) => void toggle(server, enabled)}
            />
          </li>
        ))}
        {skills.map((skill) => (
          <li
            key={`skill:${skill.name}`}
            className={cn(
              "flex items-center rounded-lg py-1.5",
              THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
            )}
          >
            <BookOpenIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-foreground/80">
                {skill.name}
              </span>
              {skill.description ? (
                <span className="block truncate text-2xs text-muted-foreground">
                  {skill.description}
                </span>
              ) : null}
            </span>
            <Switch
              checked={effectiveSkillEnabled(skill, overrides)}
              disabled={saving || locked || !canOperate}
              aria-label={gt("{name} skill", { name: skill.name })}
              onCheckedChange={(enabled) => void toggleSkill(skill, enabled)}
            />
          </li>
        ))}
      </ul>
      {/* Kept last: the details card treats a section whose last child is empty as empty. */}
      <p className="px-2.5 pt-1 text-2xs text-muted-foreground">{note}</p>
    </ThreadDetailsSection>
  );
}
