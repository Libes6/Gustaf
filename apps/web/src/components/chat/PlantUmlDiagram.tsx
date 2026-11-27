import DOMPurify from "dompurify";
import { T, useGT, Var } from "gt-react";
import { use, useState } from "react";

import { serializeCodeBlockToMarkdown } from "../../markdown-clipboard";
import { Button } from "../ui/button";

type PlantUmlCore = typeof import("@plantuml/core");
type EngineLoad =
  | { readonly status: "loaded"; readonly core: PlantUmlCore }
  | { readonly status: "failed" };

type RenderResult =
  | { readonly status: "ready"; readonly svg: string }
  | { readonly status: "error"; readonly reason: "load" }
  | { readonly status: "error"; readonly reason: "render"; readonly message: string | null };

let engineLoad: Promise<EngineLoad> | null = null;
const renderCache = new Map<string, Promise<RenderResult>>();
const RENDER_CACHE_LIMIT = 64;
const MAX_SVG_SIZE = 8192;

function attachVizGlobal(vizModule: unknown): void {
  const target = globalThis as { PLANTUML_VIZ?: unknown; Viz?: unknown };
  if (target.PLANTUML_VIZ) return;
  const record =
    typeof vizModule === "object" && vizModule !== null
      ? (vizModule as { instance?: unknown; default?: { instance?: unknown } })
      : null;
  const candidate =
    typeof record?.instance === "function"
      ? record
      : typeof record?.default?.instance === "function"
        ? record.default
        : target.Viz;
  if (candidate) {
    target.PLANTUML_VIZ = candidate;
  }
}

function loadEngine(): Promise<EngineLoad> {
  engineLoad ??= Promise.all([
    import("@plantuml/core/viz-global.js").then((vizModule) => {
      attachVizGlobal(vizModule);
    }),
    import("@plantuml/core"),
  ]).then(
    ([, core]): EngineLoad => ({ status: "loaded", core }),
    (): EngineLoad => ({ status: "failed" }),
  );
  return engineLoad;
}

export function normalizePlantUmlSource(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return "";
  if (/^@start/i.test(trimmed)) return trimmed;
  return `@startuml\n${trimmed}\n@enduml`;
}

async function renderPlantUml(source: string, dark: boolean): Promise<RenderResult> {
  const engine = await loadEngine();
  if (engine.status === "failed") {
    engineLoad = null;
    return { status: "error", reason: "load" };
  }
  const normalized = normalizePlantUmlSource(source);
  const lines = normalized.split(/\r\n|\r|\n/);
  return new Promise<RenderResult>((resolve) => {
    try {
      engine.core.renderToString(
        lines,
        (svg) => resolve({ status: "ready", svg }),
        (message) =>
          resolve({
            status: "error",
            reason: "render",
            message: message || null,
          }),
        { dark, maxSvgSize: MAX_SVG_SIZE },
      );
    } catch (error) {
      resolve({
        status: "error",
        reason: "render",
        message: error instanceof Error ? error.message : null,
      });
    }
  });
}

function loadRenderedPlantUml(source: string, dark: boolean): Promise<RenderResult> {
  const key = `${dark ? "dark" : "light"}:${normalizePlantUmlSource(source)}`;
  let entry = renderCache.get(key);
  if (!entry) {
    if (renderCache.size >= RENDER_CACHE_LIMIT) {
      const oldest = renderCache.keys().next().value;
      if (oldest !== undefined) renderCache.delete(oldest);
    }
    entry = renderPlantUml(source, dark).then((result) => {
      if (result.status === "error" && result.reason === "load") {
        renderCache.delete(key);
      }
      return result;
    });
    renderCache.set(key, entry);
  }
  return entry;
}

let purifier: ReturnType<typeof DOMPurify> | null = null;

// Diagrams can come from untrusted PR descriptions or workspace files; strip
// active elements and external references before mounting into the DOM.
function sanitizePlantUmlSvg(svg: string): Node {
  purifier ??= DOMPurify(window);
  return purifier.sanitize(svg, {
    FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
    FORBID_TAGS: ["a", "image", "foreignObject", "script", "style"],
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
  });
}

let expandedImageUrl: string | null = null;

/**
 * A blob URL, unlike a data URL, passes the desktop connect-src policy that media
 * save and copy actions fetch through.
 */
function diagramImageUrl(svg: SVGSVGElement): string {
  const element = svg.cloneNode(true) as SVGSVGElement;
  element.style.maxWidth = "none";
  element.style.backgroundColor = getComputedStyle(document.body).backgroundColor;
  if (expandedImageUrl) URL.revokeObjectURL(expandedImageUrl);
  expandedImageUrl = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(element)], { type: "image/svg+xml" }),
  );
  return expandedImageUrl;
}

export function PlantUmlDiagram({
  source,
  language = "plantuml",
  theme,
  onExpand,
}: {
  source: string;
  language?: string;
  theme: "light" | "dark";
  onExpand: (imageUrl: string) => void;
}) {
  const gt = useGT();
  const [, setAttempt] = useState(0);
  const dark = theme === "dark";
  const result = use(loadRenderedPlantUml(source, dark));

  const mountSvg = (container: HTMLSpanElement) => {
    if (result.status !== "ready") return;
    const fragment = sanitizePlantUmlSvg(result.svg);
    const svg = fragment instanceof DocumentFragment ? fragment.querySelector("svg") : null;
    if (svg) {
      svg.style.maxWidth = "100%";
      svg.style.height = "auto";
    }
    container.replaceChildren(fragment);
    return () => container.replaceChildren();
  };

  if (result.status === "error") {
    const message =
      result.reason === "load"
        ? gt("The diagram renderer failed to load.")
        : (result.message ?? gt("The diagram could not be rendered."));
    return (
      <div
        className="chat-markdown-plantuml overflow-x-auto"
        data-markdown-plantuml=""
        data-markdown-copy={serializeCodeBlockToMarkdown(source, language)}
      >
        <PlantUmlDiagramError
          message={message}
          source={source}
          {...(result.reason === "load"
            ? {
                onRetry: () => {
                  engineLoad = null;
                  renderCache.clear();
                  setAttempt((attempt) => attempt + 1);
                },
              }
            : {})}
        />
      </div>
    );
  }

  return (
    <div
      className="chat-markdown-plantuml overflow-x-auto"
      data-markdown-plantuml=""
      data-markdown-copy={serializeCodeBlockToMarkdown(source, language)}
    >
      <button
        type="button"
        aria-label={gt("Expand diagram")}
        className="block w-full cursor-zoom-in rounded-md focus-visible:outline-2 focus-visible:outline-ring"
        onClick={(event) => {
          const svg = event.currentTarget.querySelector("svg");
          if (svg) onExpand(diagramImageUrl(svg));
        }}
      >
        <span ref={mountSvg} className="flex w-full justify-center" />
      </button>
    </div>
  );
}

function PlantUmlDiagramError({
  message,
  source,
  onRetry,
}: {
  message: string;
  source: string;
  onRetry?: () => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 text-xs text-destructive">
          <T>
            Unable to render diagram: <Var>{message}</Var>
          </T>
        </p>
        {onRetry ? (
          <Button type="button" variant="ghost" size="xs" onClick={onRetry}>
            <T>Retry</T>
          </Button>
        ) : null}
      </div>
      <pre
        data-thread-find-ignore
        className="mt-2 mb-0 overflow-auto font-mono text-xs whitespace-pre-wrap"
      >
        {source}
      </pre>
    </div>
  );
}
