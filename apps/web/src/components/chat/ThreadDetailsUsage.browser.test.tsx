import "~/index.css";

import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProviderInstanceId,
  UsageLimitSourceId,
  type UsageLimitSourceSnapshot,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { ThreadDetailsUsage } from "./ThreadDetailsUsage";

it("customizes individual limits locally and restores hidden windows", async () => {
  const previous = getClientSettings();
  using settings = new DisposableStack();
  settings.defer(() => __setClientSettingsForTests(previous));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const providerInstanceId = ProviderInstanceId.make("gemini");
  const sources: UsageLimitSourceSnapshot[] = [
    {
      id: UsageLimitSourceId.make("quota"),
      kind: "http",
      label: "Quota server",
      checkedAt: "2026-01-01T00:00:00.000Z",
      accounts: [],
      quotaAccounts: [
        {
          id: "gemini",
          label: "Gemini",
          providerInstanceId,
          windows: [
            { id: "pro", kind: "session", label: "Pro · 5 hours", usedPercent: 35 },
            { id: "flash", kind: "session", label: "Flash · 5 hours", usedPercent: 60 },
          ],
        },
      ],
    },
  ];
  const card = (environment: string) => (
    <ThreadDetailsUsage
      environmentId={EnvironmentId.make(environment)}
      providerInstanceId={providerInstanceId}
      model={null}
      providers={[]}
      sources={sources}
    />
  );
  await using screen = await render(card("local"));
  await userEvent.click(screen.getByRole("button", { name: "Customize limits" }));
  const dialog = page.getByRole("dialog", { name: "Customize limits" });
  const pro = dialog.getByRole("textbox", { name: "Gemini · Pro · 5 hours" });
  await pro.fill("  Deep work  ");
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  await expect.element(screen.getByRole("link", { name: "Deep work: 35% used" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Flash · 5 hours: 60% used" }))
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Customize limits" }));
  const move = dialog.getByRole("button", { name: "Move Gemini · Pro · 5 hours" });
  move.element().focus();
  await userEvent.keyboard("{ArrowDown}");
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  const labels = () =>
    [...screen.container.querySelectorAll("a")].map((link) => link.getAttribute("aria-label"));
  await expect.poll(labels).toEqual(["Flash · 5 hours: 60% used", "Deep work: 35% used"]);

  await userEvent.click(screen.getByRole("button", { name: "Customize limits" }));
  const flashGrip = dialog.getByRole("button", { name: "Move Gemini · Flash · 5 hours" }).element();
  const start = flashGrip.getBoundingClientRect();
  const end = move.element().getBoundingClientRect();
  const pointer = (type: string, top: number, buttons: number) =>
    new PointerEvent(type, {
      bubbles: true,
      isPrimary: true,
      pointerType: "mouse",
      clientX: start.left + start.width / 2,
      clientY: top + start.height / 2,
      buttons,
    });
  await act(() => {
    flashGrip.dispatchEvent(pointer("pointerdown", start.top, 1));
    document.dispatchEvent(pointer("pointermove", start.top + 8, 1));
  });
  await act(() => document.dispatchEvent(pointer("pointermove", end.top, 1)));
  await act(() => flashGrip.dispatchEvent(pointer("pointerup", end.top, 0)));
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  await expect.poll(labels).toEqual(["Deep work: 35% used", "Flash · 5 hours: 60% used"]);

  await userEvent.click(screen.getByRole("button", { name: "Customize limits" }));
  move.element().focus();
  await userEvent.keyboard(" ");
  await expect.element(move).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{ArrowDown}");
  const announcement = () => dialog.element().querySelector('[role="status"]')?.textContent;
  await expect.poll(announcement).toContain("position 2 of 2");
  await expect.element(move).toHaveFocus();

  await userEvent.keyboard("{Escape}");
  await expect.poll(announcement).toContain("Move canceled");
  await expect.element(move).toHaveAttribute("aria-pressed", "false");
  await expect.element(move).toHaveFocus();
  await expect.element(dialog).toBeVisible();
  await userEvent.keyboard("{Enter}{ArrowDown}{Enter}");
  await expect.poll(announcement).toContain("Dropped");
  await expect.element(move).toHaveFocus();
  await userEvent.keyboard("{ArrowUp}");

  const showPro = dialog.getByRole("checkbox", { name: "Show Gemini · Pro · 5 hours" });
  const showFlash = dialog.getByRole("checkbox", { name: "Show Gemini · Flash · 5 hours" });
  await userEvent.click(showPro);
  await userEvent.click(showFlash);
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  await expect.element(screen.getByText("All limits are hidden")).toBeVisible();
  expect(labels()).toEqual([]);

  await screen.rerender(card("remote"));
  await expect.element(screen.getByRole("link", { name: "Pro · 5 hours: 35% used" })).toBeVisible();
  await screen.rerender(card("local"));
  await userEvent.click(screen.getByRole("button", { name: "Customize limits" }));
  await userEvent.click(showPro);
  await userEvent.click(showFlash);
  await pro.fill("");
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  await expect.element(screen.getByRole("link", { name: "Pro · 5 hours: 35% used" })).toBeVisible();
  expect(labels()).toEqual(["Pro · 5 hours: 35% used", "Flash · 5 hours: 60% used"]);
  expect(getClientSettings().threadDetailsQuotaNames).toEqual({});
  expect(getClientSettings().threadDetailsHiddenQuotas).toEqual([]);
});
