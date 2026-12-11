import { BlurView } from "expo-blur";
import { Platform, StyleSheet, View, type ColorValue } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";

export function GlassBackdrop(props: { readonly fallbackColor?: ColorValue }) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const supportsBlur = Platform.OS === "ios";
  const color = props.fallbackColor ?? themeVariables["--color-glass-fallback"];
  return (
    <>
      {supportsBlur ? (
        <BlurView
          pointerEvents="none"
          intensity={80}
          tint={themeAppearance === "dark" ? "dark" : "default"}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents="none"
        className="absolute inset-0 bg-glass-fallback"
        style={{
          backgroundColor: color,
          experimental_backgroundImage:
            Platform.OS === "android"
              ? themeAppearance === "dark"
                ? "linear-gradient(125deg, rgba(255,255,255,0.09), transparent 65%)"
                : "linear-gradient(125deg, rgba(255,255,255,0.5), transparent 65%)"
              : undefined,
        }}
      />
    </>
  );
}
