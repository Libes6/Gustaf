import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OverlayPortal } from "./OverlayPortal";

export function CameraPanel(props: {
  readonly onClose: () => void;
  readonly hingeInset: number;
  readonly preview: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const panel: ViewStyle = {
    height: "47%",
    marginLeft: props.hingeInset,
  };
  return (
    <OverlayPortal>
      <View className="flex-1" accessibilityViewIsModal onAccessibilityEscape={props.onClose}>
        <View
          pointerEvents="none"
          className="absolute inset-x-0 bottom-0 overflow-hidden rounded-t-[32px] bg-black"
          style={panel}
        >
          {props.preview}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Cancel")}
          className="flex-1"
          onPress={props.onClose}
        />
        <View
          className="items-center justify-end"
          style={[panel, { paddingBottom: Math.max(insets.bottom + 8, 32) }]}
        >
          {props.children}
        </View>
      </View>
    </OverlayPortal>
  );
}
