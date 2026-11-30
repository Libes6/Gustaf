import "~/index.css";

import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";

it("keeps the layout dialog interactive after a pointer drag", async () => {
  await using screen = await render(<SidebarRowLayoutRow />);
  await userEvent.click(screen.getByRole("button", { name: "Customize" }));
  const dialog = page.getByRole("dialog", { name: "Sidebar thread rows" });
  const chip = dialog.getByRole("button", { name: "Move Spacer" }).first().element();
  const bounds = chip.getBoundingClientRect();
  const x = bounds.left + 5;
  const y = bounds.top + bounds.height / 2;
  const pointer = (type: string, clientX: number, buttons: number) =>
    new PointerEvent(type, {
      bubbles: true,
      isPrimary: true,
      pointerType: "mouse",
      clientX,
      clientY: y,
      buttons,
    });
  await act(() => {
    chip.dispatchEvent(pointer("pointerdown", x, 1));
    document.dispatchEvent(pointer("pointermove", x + 20, 1));
  });
  const overlay = document.querySelector<HTMLElement>("body > .pointer-events-none");
  try {
    expect(overlay).not.toBeNull();
    expect(getComputedStyle(overlay!).pointerEvents).toBe("none");
  } finally {
    await act(() => chip.dispatchEvent(pointer("pointerup", x + 20, 0)));
  }
  await userEvent.click(dialog.getByText("Sidebar thread rows"));
  await expect.element(dialog).toBeVisible();
});
