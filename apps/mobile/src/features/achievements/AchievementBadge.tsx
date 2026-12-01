import { Image } from "expo-image";
import type { ImageStyle } from "react-native";

import { achievementArtSource } from "./achievementArt";

const BADGE_SIZE = 44;

export function AchievementBadge(props: {
  readonly artName: string;
  readonly locked?: boolean;
  readonly size?: number;
}) {
  const size = props.size ?? BADGE_SIZE;
  const style: ImageStyle = {
    width: size,
    height: size,
    opacity: props.locked ? 0.38 : 1,
  };
  return (
    <Image
      source={achievementArtSource(props.artName)}
      style={style}
      contentFit="contain"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
