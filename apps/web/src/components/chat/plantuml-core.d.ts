declare module "@plantuml/core" {
  export interface PlantUmlRenderOptions {
    readonly dark?: boolean;
    readonly maxSvgSize?: number;
  }

  export function render(
    lines: ReadonlyArray<string>,
    targetId: string,
    options?: PlantUmlRenderOptions,
  ): void;

  export function renderToString(
    lines: ReadonlyArray<string>,
    onSuccess: (svg: string) => void,
    onError: (message: string) => void,
    options?: PlantUmlRenderOptions,
  ): void;
}

declare module "@plantuml/core/viz-global.js" {
  const viz: {
    readonly instance?: () => Promise<unknown>;
    readonly default?: { readonly instance?: () => Promise<unknown> };
  };
  export default viz;
}
