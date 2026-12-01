import { useAtom } from "@effect/atom-react";
import { achievementArtName, achievementCopy } from "@t3tools/client-runtime/state/achievements";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "../ui/button";
import { achievementAnnouncementsAtom } from "./achievementAnnouncements";
import { achievementArtUrl } from "./achievementArt";

const VISIBLE_MS = 4_000;

/** The unlock notice: one at a time, bottom right, gone after a few seconds. */
export function AchievementUnlockedCard() {
  const gt = useGT();
  const m = useMessages();
  const [queue, setQueue] = useAtom(achievementAnnouncementsAtom);
  const earned = queue[0];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses the shown notice on a wall-clock timer
  useEffect(() => {
    if (earned === undefined) return;
    const timer = window.setTimeout(() => setQueue((current) => current.slice(1)), VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [earned, setQueue]);

  const copy = earned === undefined ? null : achievementCopy(earned.id, earned.tier);
  const art =
    earned === undefined ? null : achievementArtUrl(achievementArtName(earned.id, earned.tier));
  const dismiss = () => setQueue((current) => current.slice(1));

  // The live region stays mounted so screen readers announce what appears in it.
  return (
    <div className="fixed right-4 bottom-4 z-100 max-w-[calc(100%-2rem)]" role="status">
      {copy === null ? null : (
        <div className="dropdown-glass flex w-84 max-w-full items-center gap-1 rounded-lg p-2 text-popover-foreground shadow-xl shadow-black/25">
          <Link
            className="flex min-w-0 flex-1 items-center gap-3 text-sm"
            onClick={dismiss}
            to="/achievements"
          >
            {art === null ? null : (
              <img
                alt=""
                className="size-14 shrink-0 rounded-md"
                height={56}
                src={art}
                width={56}
              />
            )}
            <span className="flex min-w-0 flex-col">
              <span className="text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
                <T>Achievement unlocked</T>
              </span>
              <span className="truncate font-medium">{m(copy.title)}</span>
              <span className="truncate text-muted-foreground">{m(copy.description)}</span>
            </span>
          </Link>
          <Button
            aria-label={gt("Dismiss notification")}
            onClick={dismiss}
            size="icon-xs"
            variant="ghost"
          >
            <XIcon />
          </Button>
        </div>
      )}
    </div>
  );
}
