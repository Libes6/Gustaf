import { createContext } from "react";
import type { usePanGesture } from "react-native-gesture-handler";

export const DrawerPan = createContext<ReturnType<typeof usePanGesture> | undefined>(undefined);
export const OpenPhoneThreadDrawer = createContext<(() => void) | null>(null);
