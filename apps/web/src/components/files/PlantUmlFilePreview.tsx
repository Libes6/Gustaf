import { lazy, Suspense } from "react";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

const PlantUmlViewer = lazy(() => import("./PlantUmlViewer"));

export function PlantUmlFilePreview(props: { readonly text: string }) {
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <PlantUmlViewer key={props.text} {...props} />
    </Suspense>
  );
}
