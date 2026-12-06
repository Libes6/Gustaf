import { GUIDE_CATALOG, type Guide } from "@t3tools/client-runtime/state/guides";
import { ACHIEVEMENT_DEFINITIONS } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

it("keeps guide IDs unique and links to known achievements and routes", () => {
  const guides: readonly Guide[] = GUIDE_CATALOG;
  const achievements = new Set(ACHIEVEMENT_DEFINITIONS.map(({ id }) => id));
  const routeFiles = import.meta.glob("../../routes/_chat.*.tsx");

  expect(new Set(guides.map(({ id }) => id)).size).toBe(guides.length);
  for (const guide of guides) {
    expect(guide.steps.length).toBeGreaterThanOrEqual(3);
    expect(guide.steps.length).toBeLessThanOrEqual(5);
    if (guide.achievementId) expect(achievements.has(guide.achievementId)).toBe(true);
    if (guide.settingsRoute) {
      const route = guide.settingsRoute.replaceAll("/", ".");
      expect(routeFiles).toHaveProperty([`../../routes/_chat${route}.tsx`]);
    }
  }
});
