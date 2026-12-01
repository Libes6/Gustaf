import { createFileRoute } from "@tanstack/react-router";

import { AchievementsPage } from "../components/achievements/AchievementsPage";
import { usePrimarySettings } from "../hooks/useSettings";
import { useMergedAchievements } from "../state/achievements";

function AchievementsRoute() {
  const states = useMergedAchievements();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  return <AchievementsPage states={states} timestampFormat={timestampFormat} />;
}

export const Route = createFileRoute("/_chat/achievements")({
  component: AchievementsRoute,
});
