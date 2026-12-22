import { randomUUID } from "../lib/utils";
import type { ProjectIconOverride, ScopedThreadRef, ThreadGroup } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { lazy, Suspense, useState } from "react";

import { readThreadShells } from "../state/entities";
import { useThreadActions } from "../hooks/useThreadActions";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { m } from "../i18n/messages";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { ThreadGroupGlyph } from "./sidebar/SidebarThreadGroupHeading";
import { threadGroupDialogAtom } from "./threadGroupDialogState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

const ProjectIconPickerDialog = lazy(() =>
  import("./settings/ProjectIconPickerDialog").then((module) => ({
    default: module.ProjectIconPickerDialog,
  })),
);

function closeDialog() {
  appAtomRegistry.set(threadGroupDialogAtom, null);
}

export function ThreadGroupDialogHost() {
  const request = useAtomValue(threadGroupDialogAtom);
  return request ? <ThreadGroupDialog request={request} /> : null;
}

function ThreadGroupDialog(props: {
  request: { threadRef: ScopedThreadRef; mode: "create" | "edit" };
}) {
  const gt = useGT();
  const { setThreadGroup } = useThreadActions();
  const current = readThreadShells().find(
    (thread) =>
      thread.environmentId === props.request.threadRef.environmentId &&
      thread.id === props.request.threadRef.threadId,
  )?.group;
  const [name, setName] = useState(props.request.mode === "edit" ? (current?.name ?? "") : "");
  const [icon, setIcon] = useState<ProjectIconOverride | null>(current?.icon ?? null);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [saving, setSaving] = useState(false);

  const groups = new Map<string, ThreadGroup>();
  for (const thread of readThreadShells()) {
    if (thread.group && thread.group.id !== current?.id) groups.set(thread.group.id, thread.group);
  }

  const save = async (existing?: ThreadGroup) => {
    const trimmed = name.trim();
    if ((!existing && !trimmed) || saving) return;
    setSaving(true);
    const iconField = icon ? { icon } : {};
    const members =
      !existing && props.request.mode === "edit" && current
        ? readThreadShells().filter((thread) => thread.group?.id === current.id)
        : [];
    const targets =
      members.length > 0
        ? members
        : [
            {
              environmentId: props.request.threadRef.environmentId,
              id: props.request.threadRef.threadId,
              group: current ?? null,
            },
          ];
    const groupId = props.request.mode === "edit" && current ? current.id : randomUUID();
    let failed = false;
    for (const thread of targets) {
      const group: ThreadGroup = existing ?? { id: groupId, name: trimmed, ...iconField };
      const result = await setThreadGroup(
        { environmentId: thread.environmentId, threadId: thread.id },
        group,
        thread.group ?? null,
      );
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        failed = true;
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not update the group"),
            description: thrownErrorMessage(error, m) ?? gt("An error occurred."),
          }),
        );
        break;
      }
    }
    setSaving(false);
    if (!failed) closeDialog();
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <DialogPopup className="w-full sm:w-[28rem]">
          <DialogHeader>
            <DialogTitle>
              {props.request.mode === "edit" ? <T>Edit group</T> : <T>New group</T>}
            </DialogTitle>
            <DialogDescription>
              <T>The name and icon show on every thread in the group.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {groups.size > 0 && (
              <div className="flex flex-col gap-1">
                <Label>
                  <T>Move to group</T>
                </Label>
                {Array.from(groups.values(), (group) => (
                  <Button
                    key={group.id}
                    type="button"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => void save(group)}
                  >
                    <ThreadGroupGlyph icon={group.icon ?? null} className="size-4" />
                    <span className="truncate">{group.name}</span>
                  </Button>
                ))}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="thread-group-name">
                <T>Name</T>
              </Label>
              <Input
                id="thread-group-name"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
              />
            </div>
            <div className="flex items-center gap-3">
              <ThreadGroupGlyph icon={icon} className="size-5 shrink-0" />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPickingIcon(true)}
              >
                <T>Choose icon</T>
              </Button>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDialog}>
              <T>Cancel</T>
            </Button>
            <Button type="button" disabled={!name.trim() || saving} onClick={() => void save()}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      {pickingIcon ? (
        <Suspense fallback={null}>
          <ProjectIconPickerDialog
            current={icon}
            projectName={name.trim() || "Group"}
            open={pickingIcon}
            onOpenChange={setPickingIcon}
            onSelect={(next) => {
              setIcon(next);
              setPickingIcon(false);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
