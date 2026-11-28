import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** After editing a loaded reply, drop the extra pages on the next focus, not on rerender. */
export function useClearStaleExtraOnFocus(
  extraEdited: RefObject<boolean>,
  clear: () => void,
): void {
  const clearRef = useRef(clear);
  const extraEditedRef = useRef(extraEdited);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the focus callback stable while inputs change every render
  useLayoutEffect(() => {
    clearRef.current = clear;
    extraEditedRef.current = extraEdited;
  });
  useFocusEffect(
    useCallback(() => {
      if (!extraEditedRef.current.current) return;
      clearRef.current();
    }, []),
  );
}
