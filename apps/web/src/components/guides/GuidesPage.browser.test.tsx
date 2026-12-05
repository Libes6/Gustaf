import type { GuideId } from "@t3tools/client-runtime/state/guides";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { GuidesPage } from "./GuidesPage";

function GuideSelection() {
  const [selectedGuide, setSelectedGuide] = useState<GuideId | undefined>("schedule");
  return <GuidesPage selectedGuide={selectedGuide} onSelectGuide={setSelectedGuide} />;
}

it("opens the selected guide and changes which guide shows its steps", async () => {
  await using _screen = await render(<GuideSelection />);
  const dialog = page.getByRole("dialog", { name: "Guides" });
  const schedule = dialog.getByRole("button", { name: "Run a task on a schedule" });
  const phone = dialog.getByRole("button", { name: "Use Gustaf from your phone" });

  await expect.element(schedule).toHaveAttribute("aria-expanded", "true");
  await expect
    .element(dialog.getByRole("link", { name: "Open setting" }))
    .toHaveAttribute("href", "/settings/scheduled-tasks");

  await phone.click();
  await expect.element(schedule).toHaveAttribute("aria-expanded", "false");
  await expect
    .element(dialog.getByRole("link", { name: "Open setting" }))
    .toHaveAttribute("href", "/settings/access");
});
