import { GUIDE_CATALOG, type Guide, type GuideId } from "@t3tools/client-runtime/state/guides";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ScrollArea } from "../ui/scroll-area";
import { WorkspacePageContainer } from "../WorkspacePageContainer";

const guides: readonly Guide[] = GUIDE_CATALOG;

export function GuidesPage({
  selectedGuide,
  onSelectGuide,
}: {
  readonly selectedGuide: GuideId | undefined;
  readonly onSelectGuide: (guide: GuideId | undefined) => void;
}) {
  const gt = useGT();
  const m = useMessages();

  return (
    <AppRouteModal label={gt("Guides")}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2">
          <h1 className="min-w-0 flex-1 text-sm font-medium">
            <T>Guides</T>
          </h1>
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1">
          <WorkspacePageContainer width="wide">
            <ul className="grid list-none gap-3 p-0">
              {guides.map((guide) => (
                <li
                  id={guide.id}
                  key={guide.id}
                  className="rounded-lg border border-border bg-card p-4"
                >
                  <Collapsible
                    open={guide.id === selectedGuide}
                    onOpenChange={(open) => onSelectGuide(open ? guide.id : undefined)}
                  >
                    <h2>
                      <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 rounded-sm text-start text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
                        {m(guide.title)}
                        <ChevronDownIcon
                          aria-hidden
                          className="size-4 shrink-0 group-data-open:rotate-180"
                        />
                      </CollapsibleTrigger>
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">{m(guide.why)}</p>
                    <CollapsiblePanel animate={false}>
                      <ol className="mt-3 list-decimal space-y-2 ps-5 text-sm">
                        {guide.steps.map((step) => (
                          <li key={step}>{m(step)}</li>
                        ))}
                      </ol>
                      {guide.settingsRoute && (
                        <div className="mt-4">
                          <Button
                            size="sm"
                            variant="outline"
                            render={<Link to={guide.settingsRoute} />}
                          >
                            {guide.settingsRoute === "/usage"
                              ? gt("Open usage")
                              : gt("Open setting")}
                          </Button>
                        </div>
                      )}
                    </CollapsiblePanel>
                  </Collapsible>
                </li>
              ))}
            </ul>
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}
