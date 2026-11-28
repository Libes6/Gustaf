import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** Runs once when the thread regains focus after pushing thread settings, not on unrelated rerenders. */
export function useThreadSettingsRouteDismissal(
  settingsRoutePresented: RefObject<boolean>,
  onDismissed: () => void,
): void {
  const onDismissedRef = useRef(onDismissed);
  const settingsRoutePresentedRef = useRef(settingsRoutePresented);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the focus callback stable while inputs change every render
  useLayoutEffect(() => {
    onDismissedRef.current = onDismissed;
    settingsRoutePresentedRef.current = settingsRoutePresented;
  });

  useFocusEffect(
    useCallback(() => {
      if (!settingsRoutePresentedRef.current.current) {
        return;
      }
      onDismissedRef.current();
    }, []),
  );
}
