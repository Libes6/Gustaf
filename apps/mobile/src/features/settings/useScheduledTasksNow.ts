import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { AppState } from "react-native";

const TICK_MS = 60_000;

/** Wall clock for scheduled-task relative labels; ticks only while this screen is focused. */
export function useScheduledTasksNow(): number {
  const [now, setNow] = useState(Date.now);
  useFocusEffect(
    useCallback(() => {
      const updateNow = () => setNow(Date.now());
      updateNow();
      const timer = setInterval(updateNow, TICK_MS);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") updateNow();
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, []),
  );
  return now;
}
