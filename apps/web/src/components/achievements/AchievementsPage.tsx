import {
  achievementCategoryTitle,
  achievementCopy,
} from "@t3tools/client-runtime/state/achievements";
import type { AchievementState } from "@t3tools/client-runtime/state/achievements";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { formatCount, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { InlineButton } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { achievementArtUrl } from "./achievementArt";
import {
  achievementGroups,
  unlockedAchievementCount,
  type AchievementCardModel,
  type AchievementProgressUnit,
} from "./achievementView";

function progressText(
  gt: ReturnType<typeof useGT>,
  unit: AchievementProgressUnit,
  value: number,
  goal: number,
  locale: string,
): string {
  if (unit === "usd") {
    return gt("{saved} of {goal} saved", {
      saved: formatUsd(value, locale),
      goal: formatUsd(goal, locale),
    });
  }
  if (unit === "tokens") {
    return gt("{burned} of {goal} tokens", {
      burned: formatTokens(value),
      goal: formatTokens(goal),
    });
  }
  if (unit === "days") {
    return gt("{days} of {goal} days", {
      days: formatCount(value, locale),
      goal: formatCount(goal, locale),
    });
  }
  return gt("{progress} of {goal} harnesses", {
    progress: formatCount(value, locale),
    goal: formatCount(goal, locale),
  });
}

function AchievementCard({
  card,
  timestampFormat,
}: {
  readonly card: AchievementCardModel;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const copy = card.secret ? null : achievementCopy(card.id, card.shownTier);
  const art = card.artName === null ? null : achievementArtUrl(card.artName);
  const title = card.secret ? gt("???") : m(copy!.title);
  const description = card.secret ? gt("Hidden achievement") : m(copy!.description);

  return (
    <li className="flex min-w-0 gap-3 rounded-lg border border-border bg-card p-3">
      {art === null ? (
        <div aria-hidden className="size-16 shrink-0 rounded-md bg-muted" />
      ) : (
        <img
          alt=""
          className={cn("size-16 shrink-0", card.locked && "grayscale opacity-40")}
          data-art={card.artName}
          height={64}
          loading="lazy"
          src={art}
          width={64}
        />
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
        {card.unlockedAt !== null ? (
          <p className="text-xs text-muted-foreground">
            {gt("Unlocked {when}", {
              when: formatDateTimeTimestamp(card.unlockedAt, timestampFormat),
            })}
          </p>
        ) : null}
        {card.progress !== null ? (
          <p className="text-xs text-muted-foreground">
            {progressText(gt, card.progress.unit, card.progress.value, card.progress.goal, locale)}
          </p>
        ) : null}
        {card.guideId !== null || card.tryIt !== null ? (
          <div className="flex flex-wrap gap-x-3 text-sm">
            {card.guideId !== null && (
              <InlineButton
                render={<Link to="/guides" search={{ guide: card.guideId }} hash={card.guideId} />}
                tone="muted"
              >
                <T>How to get it</T>
              </InlineButton>
            )}
            {card.tryIt !== null && (
              <InlineButton render={<Link to={card.tryIt} />} tone="muted">
                {gt("Try it", {
                  $context: "link to the settings page for a locked achievement",
                })}
              </InlineButton>
            )}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function AchievementsBoard({
  states,
  timestampFormat,
}: {
  readonly states: readonly AchievementState[];
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const m = useMessages();
  const unlocked = unlockedAchievementCount(states);
  return (
    <div className="flex flex-col gap-8">
      <p className="text-sm text-muted-foreground">
        {gt("{unlocked} / {total}", { unlocked: String(unlocked), total: String(states.length) })}
      </p>
      {achievementGroups(states).map((group) => (
        <section className="flex flex-col gap-3" key={group.category}>
          <h2 className="text-sm font-medium text-foreground">
            {m(achievementCategoryTitle(group.category))}
          </h2>
          <ul className="grid list-none gap-3 p-0 sm:grid-cols-2">
            {group.cards.map((card) => (
              <AchievementCard card={card} key={card.id} timestampFormat={timestampFormat} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function AchievementsPage({
  states,
  timestampFormat,
}: {
  readonly states: readonly AchievementState[] | null;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  return (
    <AppRouteModal label={gt("Achievements")}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2">
          <WorkspaceBreadcrumb ariaLabel={gt("Achievements breadcrumb")} className="min-w-0 flex-1">
            <WorkspaceBreadcrumbItem>
              <Link to="/usage">
                <T>Usage</T>
              </Link>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <h1>
                <T>Achievements</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <span className="text-sm">
            <InlineButton render={<Link to="/guides" />} tone="muted">
              <T>Guides</T>
            </InlineButton>
          </span>
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1">
          <WorkspacePageContainer width="wide">
            {states === null ? (
              <p className="text-sm text-muted-foreground">
                <T>Loading achievements…</T>
              </p>
            ) : (
              <AchievementsBoard states={states} timestampFormat={timestampFormat} />
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}
