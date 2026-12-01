import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAchievementsView } from "../../state/achievements";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { AchievementBadge } from "./AchievementBadge";
import {
  ACHIEVEMENT_TOTAL,
  achievementGroups,
  achievementUnlockedCount,
} from "./achievementDisplay";

export function AchievementsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const view = useAchievementsView();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const insets = useSafeAreaInsets();
  const toastsEnabled =
    !AsyncResult.isSuccess(preferences) || preferences.value.achievementToastsEnabled !== false;
  const unlocked = achievementUnlockedCount(view.states);
  const groups = achievementGroups(view.states, m);

  return (
    <SettingsScreen title={gt("Achievements")}>
      {view.ids.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt("Achievements")}
          detail={gt("Connect an environment that supports achievements.")}
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-6 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          <SettingsSection>
            <SettingsSwitchRow
              icon="bell.badge"
              label={gt("Show achievement toasts")}
              value={toastsEnabled}
              onValueChange={(enabled) => {
                void savePreferences({ achievementToastsEnabled: enabled });
              }}
            />
          </SettingsSection>
          <Text textRole="title" className="px-2 font-t3-semibold">
            {gt("{unlocked} / {total}", {
              unlocked: String(unlocked),
              total: String(ACHIEVEMENT_TOTAL),
              $context: "achievements unlocked out of the catalog",
            })}
          </Text>
          {view.pending ? (
            <AppActivityIndicator />
          ) : (
            groups.map((group) => (
              <SettingsSection key={group.category} title={group.title}>
                {group.rows.map((row) => (
                  <View
                    key={row.id}
                    accessible
                    accessibilityRole="text"
                    accessibilityLabel={[row.title, row.description, row.progress, row.unlockedOn]
                      .filter(Boolean)
                      .join(". ")}
                    className="min-h-18 flex-row items-center gap-3 px-4 py-3"
                  >
                    <AchievementBadge artName={row.artName} locked={row.locked} />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text textRole="body">{row.title}</Text>
                      <Text textRole="footnote" className="text-foreground-muted">
                        {row.description}
                      </Text>
                      {row.progress ? (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {row.progress}
                        </Text>
                      ) : null}
                      {row.unlockedOn ? (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {row.unlockedOn}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ))}
              </SettingsSection>
            ))
          )}
        </ScrollView>
      )}
    </SettingsScreen>
  );
}
