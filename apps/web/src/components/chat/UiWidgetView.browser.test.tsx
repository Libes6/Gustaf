import "~/index.css";

import type { UiWidget } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { UiWidgetView } from "./UiWidgetView";

const day = (date: string, sort: number, name: string, hours: string, tasks: string) => ({
  cells: [{ text: date, sort }, name, hours, tasks],
});

const widget: UiWidget = {
  blocks: [
    {
      type: "cards",
      items: [
        { label: "Залогано за период", value: "65:20", detail: "16.11 – 01.12" },
        { label: "Неделя 16–20", value: "25:30" },
        { label: "Неделя 23–27", value: "33:20", tone: "success" },
        { label: "Без записей", value: "19.11", detail: "четверг", tone: "warning" },
      ],
    },
    {
      type: "table",
      title: "Часы по дням",
      description: "16 ноября – 1 декабря",
      columns: [
        { label: "Дата" },
        { label: "День" },
        { label: "Часы", align: "right" },
        { label: "Задачи" },
      ],
      rows: [
        day("16.11", 1116, "Пн", "6:30", "LAVIAT-138 (2:00), 701 (1:30)"),
        day("17.11", 1117, "Вт", "6:30", "LAVIAT-138 (3:30), 699 (3:00)"),
        day("18.11", 1118, "Ср", "6:00", "700 (4:30), 701 (1:30)"),
        { ...day("19.11", 1119, "Чт", "0:00", "ничего не залогано"), tone: "warning" as const },
        day("20.11", 1120, "Пт", "6:30", "706 (6:30)"),
        day("23.11", 1123, "Пн", "7:00", "701 (5:00), 706 (2:00)"),
        day("24.11", 1124, "Вт", "6:00", "706 (4:30), 701 (1:30)"),
        day("30.11", 1130, "Пн", "6:30", "701 (4:00), 668 (2:30)"),
        { ...day("01.12", 1201, "Вт", "0:00", "сегодня пока пусто"), tone: "muted" as const },
      ],
      footer: ["Итого", "", "19:00", ""],
    },
  ],
};

describe("UiWidgetView", () => {
  it("sorts by a header click, keeps the footer last, and returns to the sent order", async () => {
    await using screen = await render(
      <div className="w-205 bg-background p-4 text-sm text-foreground">
        <UiWidgetView widget={widget} />
      </div>,
    );
    const firstColumn = () =>
      [...screen.container.querySelectorAll("tr > td:first-child")].map((cell) => cell.textContent);
    const sent = [
      "16.11",
      "17.11",
      "18.11",
      "19.11",
      "20.11",
      "23.11",
      "24.11",
      "30.11",
      "01.12",
      "Итого",
    ];
    const hours = screen.getByRole("button", { name: "Часы" });

    expect(firstColumn()).toEqual(sent);
    await hours.click();
    await expect.poll(() => firstColumn().slice(0, 2)).toEqual(["19.11", "01.12"]);
    expect(firstColumn().at(-1)).toBe("Итого");
    await hours.click();
    await hours.click();
    await expect.poll(firstColumn).toEqual(sent);

    await screen.getByRole("searchbox").fill("699");
    await expect.poll(firstColumn).toEqual(["17.11", "Итого"]);
  });
});
