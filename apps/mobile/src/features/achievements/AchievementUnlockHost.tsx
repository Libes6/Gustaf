import {
  achievementArtName,
  achievementCopy,
  newlyEarnedAchievements,
} from "@t3tools/client-runtime/state/achievements";
import type { EnvironmentId } from "@t3tools/contracts";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { mobilePreferencesAtom } from "../../state/preferences";
import { achievementEnvironment, useAchievementsView } from "../../state/achievements";
import { useEnvironmentQuery } from "../../state/query";
import { AchievementBadge } from "./AchievementBadge";
import {
  dismissAchievementBanner,
  noteEarnedAchievements,
  readAchievementBanner,
  subscribeAchievementBanner,
} from "./achievementBanner";

const BANNER_MS = 4_000;

export function AchievementUnlockHost() {
  const { ids } = useAchievementsView();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const toastsEnabled =
    !AsyncResult.isSuccess(preferences) || preferences.value.achievementToastsEnabled !== false;
  return (
    <>
      {ids.map((environmentId) => (
        <AchievementEnvironmentWatch
          key={environmentId}
          environmentId={environmentId}
          toastsEnabled={toastsEnabled}
        />
      ))}
      <AchievementBanner />
    </>
  );
}

function AchievementEnvironmentWatch(props: {
  readonly environmentId: EnvironmentId;
  readonly toastsEnabled: boolean;
}) {
  const query = useEnvironmentQuery(
    achievementEnvironment.state({ environmentId: props.environmentId, input: {} }),
  );
  const started = useRef(false);
  const previous = useRef<typeof query.successResult>(null);
  const snapshot = query.successResult?.value ?? null;
  const { toastsEnabled } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- compares successive snapshots from the environment subscription, which lives outside this render
  useEffect(() => {
    if (!snapshot || !query.successResult) return;
    if (!started.current) {
      started.current = true;
      previous.current = query.successResult;
      return;
    }
    if (previous.current === query.successResult) return;
    const before = previous.current?.value ?? null;
    previous.current = query.successResult;
    const earned = newlyEarnedAchievements(before, snapshot);
    if (earned.length > 0) noteEarnedAchievements(earned, toastsEnabled);
  }, [query.successResult, snapshot, toastsEnabled]);
  return null;
}

function AchievementBanner() {
  const earned = useSyncExternalStore(subscribeAchievementBanner, readAchievementBanner);
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses the shown banner on a wall-clock timer
  useEffect(() => {
    if (!earned) return;
    const timer = setTimeout(dismissAchievementBanner, BANNER_MS);
    return () => clearTimeout(timer);
  }, [earned]);
  if (!earned) return null;
  const copy = achievementCopy(earned.id, earned.tier);
  const title = m(copy.title);
  const description = m(copy.description);
  const label = gt("Achievement unlocked");
  const open = () => {
    dismissAchievementBanner();
    navigation.dispatch(StackActions.push("SettingsAchievements"));
  };
  return (
    <View
      pointerEvents="box-none"
      className="absolute right-4 left-4 z-[120]"
      style={{ bottom: Math.max(insets.bottom, 12) + 8 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}. ${title}. ${description}`}
        onPress={open}
      >
        <GlassSurface className="p-3" style={{ borderRadius: Platform.OS === "ios" ? 22 : 16 }}>
          <View className="flex-row items-center gap-3">
            <AchievementBadge artName={achievementArtName(earned.id, earned.tier)} size={36} />
            <View className="min-w-0 flex-1">
              <Text
                textRole="label"
                className="font-t3-semibold tracking-wide text-foreground-muted uppercase"
              >
                {label}
              </Text>
              <Text textRole="body" className="font-t3-semibold" numberOfLines={1}>
                {title}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
                {description}
              </Text>
            </View>
          </View>
        </GlassSurface>
      </Pressable>
    </View>
  );
}
