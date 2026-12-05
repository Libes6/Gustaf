import { GUIDE_CATALOG, type GuideId } from "@t3tools/client-runtime/state/guides";
import { createFileRoute } from "@tanstack/react-router";

import { GuidesPage } from "../components/guides/GuidesPage";

function GuidesRoute() {
  const { guide } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <GuidesPage
      selectedGuide={guide}
      onSelectGuide={(guide) =>
        void navigate({ search: { guide }, replace: true, resetScroll: false })
      }
    />
  );
}

export const Route = createFileRoute("/_chat/guides")({
  validateSearch: (search: Record<string, unknown>): { guide?: GuideId | undefined } => ({
    guide: GUIDE_CATALOG.find((guide) => guide.id === search.guide)?.id,
  }),
  component: GuidesRoute,
});
