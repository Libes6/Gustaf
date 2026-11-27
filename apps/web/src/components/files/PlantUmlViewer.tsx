import { T, useGT } from "gt-react";
import { useState } from "react";

import { useTheme } from "~/hooks/useTheme";

import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { PlantUmlDiagram } from "../chat/PlantUmlDiagram";

export default function PlantUmlViewer(props: { readonly text: string }) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [expanded, setExpanded] = useState<string | null>(null);
  // Refuse remote include/image directives in standalone files before layout.
  if (/^\s*!include(?:url|_many|_once)?\b|<img\s*:/im.test(props.text)) {
    return (
      <div role="alert" className="p-6 text-xs text-muted-foreground">
        <T>
          This diagram contains include or image directives. Show PlantUML source to inspect it
          safely.
        </T>
      </div>
    );
  }
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto p-6 [&_*]:animate-none!">
      <PlantUmlDiagram source={props.text} theme={resolvedTheme} onExpand={setExpanded} />
      {expanded ? (
        <ExpandedImageDialog
          preview={{ images: [{ src: expanded, name: gt("PlantUML diagram") }], index: 0 }}
          onClose={() => setExpanded(null)}
        />
      ) : null}
    </div>
  );
}
