import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

export type ThreadGroupDialogRequest = {
  readonly threadRef: ScopedThreadRef;
  readonly mode: "create" | "edit";
};

export const threadGroupDialogAtom = Atom.make<ThreadGroupDialogRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-group:dialog"),
);

export function openThreadGroupDialog(request: ThreadGroupDialogRequest): void {
  appAtomRegistry.set(threadGroupDialogAtom, request);
}
