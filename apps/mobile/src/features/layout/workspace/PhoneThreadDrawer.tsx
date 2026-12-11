import { requireNativeView } from "expo";
import { useRef, useState, type ReactNode } from "react";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useGT, useMessages } from "gt-react-native";
import {
  Keyboard,
  useWindowDimensions,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type TextInputInstance,
  type ViewProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  runOnJS,
  useSharedValue,
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useHardwareBack } from "../../../lib/backHandler";
import { Button } from "../../../components/ui/Button";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { IconButton } from "../../../components/ui/IconButton";
import { SearchField } from "../../../components/ui/SearchField";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import {
  useEnabledNavigationTabs,
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
} from "./navigation-tabs";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { WorkspaceThreadSidebar } from "./WorkspaceThreadSidebar";

import { DrawerPan, OpenPhoneThreadDrawer } from "./drawer-gesture-context";

const DrawerGestureView =
  Platform.OS === "android" ? requireNativeView<ViewProps>("T3NativeControls") : View;

export function PhoneThreadDrawer({
  children,
  enabled,
}: {
  children: ReactNode;
  enabled: boolean;
}) {
  if (Platform.OS !== "android" || !enabled) return children;
  return <PhoneDrawerHost>{children}</PhoneDrawerHost>;
}

function PhoneDrawerHost({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { themeAppearance } = useAppearancePreferences();
  const { width } = useWindowDimensions();
  const progress = useSharedValue(0);
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateX: (progress.get() - 1) * width }],
  }));
  const close = () => {
    Keyboard.dismiss();
    progress.set(
      withTiming(0, { duration: 180 }, (finished) => {
        if (finished) runOnJS(setOpen)(false);
      }),
    );
  };
  useHardwareBack(open, () => {
    close();
    return true;
  });
  const openDrawer = () => {
    progress.set(withTiming(1, { duration: 200 }));
    Keyboard.dismiss();
    setOpen(true);
  };
  const swipe = usePanGesture({
    hitSlop: { left: 0, width: 144 },
    activeOffsetX: 16,
    failOffsetX: -8,
    failOffsetY: [-14, 14],
    maxPointers: 1,
    onActivate: () => {
      runOnJS(setOpen)(true);
    },
    onUpdate: (event) => {
      progress.set(Math.min(1, Math.max(0, event.translationX / width)));
    },
    onDeactivate: (event) => {
      const reveal = !event.canceled && event.translationX > 32;
      progress.set(
        withTiming(reveal ? 1 : 0, { duration: 180 }, (finished) => {
          if (finished && !reveal) runOnJS(setOpen)(false);
        }),
      );
    },
  });
  return (
    <OpenPhoneThreadDrawer value={openDrawer}>
      <View style={{ flex: 1, overflow: "hidden" }}>
        <DrawerPan value={swipe}>
          <GestureDetector gesture={swipe}>
            <DrawerGestureView style={{ flex: 1 }}>
              <View
                collapsable={false}
                importantForAccessibility={open ? "no-hide-descendants" : "auto"}
                style={{
                  flex: 1,
                  filter: open && Number(Platform.Version) >= 31 ? [{ blur: 5 }] : undefined,
                }}
              >
                {children}
              </View>
            </DrawerGestureView>
          </GestureDetector>
        </DrawerPan>
        {open ? (
          <Animated.View style={[StyleSheet.absoluteFill, slide]}>
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Svg width="100%" height="100%">
                <Defs>
                  <LinearGradient id="drawer-glass" x1="0%" x2="100%" y1="0%" y2="16%">
                    <Stop
                      offset="0"
                      stopColor={themeAppearance === "dark" ? "#282828" : "#fafafa"}
                      stopOpacity={0.67}
                    />
                    <Stop
                      offset="1"
                      stopColor={themeAppearance === "dark" ? "#101010" : "#eeeeee"}
                      stopOpacity={0.46}
                    />
                  </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill="url(#drawer-glass)" />
              </Svg>
            </View>
            <DrawerContent close={close} />
          </Animated.View>
        ) : null}
      </View>
    </OpenPhoneThreadDrawer>
  );
}

function DrawerContent({ close }: { close: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const tabs = useEnabledNavigationTabs();
  const select = useSelectWorkspaceTab();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const { hasConnections } = useWorkspaceConnectionState();
  const { top, bottom } = useSafeAreaInsets();
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<TextInputInstance>(null);
  const links = (
    <View className="gap-1 px-6 pb-3">
      {tabs.map((tab) => (
        <Pressable
          key={tab}
          accessibilityRole="button"
          className="min-h-12 flex-row items-center gap-4 rounded-2xl px-1 active:bg-row-hover"
          onPress={() => {
            close();
            select(tab);
          }}
        >
          <SymbolView
            name={NAVIGATION_TAB_ICONS[tab]}
            size={25}
            tintColorClassName="accent-foreground"
          />
          <AppText textRole="title" className="text-foreground">
            {m(WORKSPACE_TAB_LABELS[tab])}
          </AppText>
        </Pressable>
      ))}
      <AppText textRole="footnote" className="pt-6 text-foreground-secondary">
        {gt("Chats", { $context: "navigation tab, list of chat threads" })}
      </AppText>
    </View>
  );
  return (
    <View className="flex-1" style={{ paddingTop: top + 8 }}>
      <View className="items-end px-3">
        <IconButton icon="xmark" accessibilityLabel={gt("Close")} onPress={close} />
      </View>
      <WorkspaceThreadSidebar drawer={{ header: search ? null : links, query, setQuery, close }} />
      <View
        pointerEvents="box-none"
        className="absolute inset-x-0 flex-row items-center justify-between gap-2 px-4"
        style={{ bottom: Math.max(bottom, 8) + 8 }}
      >
        {search ? (
          <>
            <SearchField
              value={query}
              inputRef={input}
              onChangeText={setQuery}
              placeholder={gt("Search threads")}
              accessibilityLabel={gt("Search threads")}
              clearAccessibilityLabel={gt("Clear search")}
            />
            <IconButton
              icon="xmark"
              accessibilityLabel={gt("Close")}
              onPress={() => {
                Keyboard.dismiss();
                setQuery("");
                setSearch(false);
              }}
            />
          </>
        ) : (
          <>
            <Button
              tone="primary"
              label={gt("New chat")}
              icon="plus"
              disabled={!hasConnections}
              onPress={() => {
                close();
                startNewTask();
              }}
            />
            <View className="flex-row rounded-full border border-border-subtle bg-glass-fallback px-1">
              <IconButton
                icon="magnifyingglass"
                accessibilityLabel={gt("Search threads")}
                onPress={() => setSearch(true)}
              />
              <IconButton
                icon="gearshape"
                accessibilityLabel={gt("Settings")}
                onPress={() => {
                  close();
                  select("settings");
                }}
              />
            </View>
          </>
        )}
      </View>
    </View>
  );
}
