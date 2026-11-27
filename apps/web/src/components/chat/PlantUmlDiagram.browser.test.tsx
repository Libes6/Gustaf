import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { PlantUmlFilePreview } from "../files/PlantUmlFilePreview";
import { MarkdownPlantUmlCodeBlock } from "./MarkdownPlantUmlCodeBlock";
import { normalizePlantUmlSource, PlantUmlDiagram } from "./PlantUmlDiagram";

const USER_SEQUENCE_DIAGRAM = `@startuml
DrawerMenu -> WebviewScreen : navigate(url, type: delivery|contacts|...)
DeepLink -> WebviewScreen : navigate(url, type: custom)
WebviewScreen -> WebView : beforeContentLoaded = SAFE_DIALOGS\\n+ HIDE_SITE_CHROME (если type ≠ custom)
WebView -> Site : загрузка страницы
note right of WebView : <style> скрывает header\\nи делает cookie прозрачной до отрисовки
@enduml`;

describe("PlantUML diagram rendering", () => {
  it("normalizes bare snippets without @startuml/@enduml", () => {
    expect(normalizePlantUmlSource("Alice -> Bob : Hi")).toBe(
      "@startuml\nAlice -> Bob : Hi\n@enduml",
    );
    expect(normalizePlantUmlSource("@startmindmap\n* Root\n@endmindmap")).toBe(
      "@startmindmap\n* Root\n@endmindmap",
    );
  });

  it("renders a real PlantUML sequence diagram with Cyrillic text and literal <style> to sanitized SVG", async () => {
    const onExpand = vi.fn();
    await using screen = await render(
      <MarkdownPlantUmlCodeBlock
        code={USER_SEQUENCE_DIAGRAM}
        language="plantuml"
        fenceTitle={null}
        theme="dark"
        isStreaming={false}
        onExpand={onExpand}
      >
        <pre>
          <code>{USER_SEQUENCE_DIAGRAM}</code>
        </pre>
      </MarkdownPlantUmlCodeBlock>,
    );

    await expect
      .poll(() => screen.container.querySelector("[data-markdown-plantuml] svg"), {
        timeout: 15_000,
      })
      .not.toBeNull();

    const svg = screen.container.querySelector("[data-markdown-plantuml] svg");
    expect(svg?.textContent).toContain("DrawerMenu");
    expect(svg?.textContent).toContain("загрузка страницы");
    expect(svg?.textContent).toContain("<style>");
    expect(svg?.querySelector("script, a, image, foreignObject")).toBeNull();

    await screen.getByRole("button", { name: "Expand diagram" }).click();
    expect(onExpand).toHaveBeenCalledTimes(1);
    expect(onExpand.mock.calls[0]?.[0]).toMatch(/^blob:/);

    await screen.getByRole("button", { name: "Show code" }).click();
    expect(screen.container.querySelector("[data-markdown-plantuml]")).toBeNull();
    expect(screen.container.textContent).toContain("DrawerMenu -> WebviewScreen");

    await screen.getByRole("button", { name: "Show diagram" }).click();
    await expect
      .poll(() => screen.container.querySelector("[data-markdown-plantuml] svg"))
      .not.toBeNull();
  });

  it("renders a bare PlantUML diagram without @startuml in light mode", async () => {
    await using screen = await render(
      <PlantUmlDiagram source="Alice -> Bob : Hello" theme="light" onExpand={vi.fn()} />,
    );

    await expect
      .poll(() => screen.container.querySelector("[data-markdown-plantuml] svg"), {
        timeout: 15_000,
      })
      .not.toBeNull();

    expect(screen.container.querySelector("[data-markdown-plantuml] svg")?.textContent).toContain(
      "Alice",
    );
  });

  it("refuses include and image directives in standalone PlantUML file previews", async () => {
    await using screen = await render(
      <PlantUmlFilePreview text={"@startuml\n!includeurl https://example.com/a.puml\n@enduml"} />,
    );

    await expect
      .poll(() => screen.container.querySelector('[role="alert"]')?.textContent ?? "", {
        timeout: 10_000,
      })
      .toContain("Show PlantUML source");
  });
});
