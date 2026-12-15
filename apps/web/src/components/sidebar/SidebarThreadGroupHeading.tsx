import type { ProjectIconColor, ProjectIconOverride, ThreadGroup } from "@t3tools/contracts";
import { ListTreeIcon } from "lucide-react";
import { createElement } from "react";

import { lucideIconByName } from "../../lib/lucideIconByName";
import { projectIconColorClassName, projectIconTintClassName } from "../../projectIconColors";
import { ProjectMonogram } from "../ProjectMonogram";
import { cn } from "~/lib/utils";

export function ThreadGroupGlyph(props: {
  icon: ProjectIconOverride | null | undefined;
  className: string;
}) {
  const { icon } = props;
  if (!icon) return <ListTreeIcon className={props.className} />;
  if (icon.kind === "emoji") {
    return (
      <span className={cn(props.className, "text-center leading-none")} aria-hidden>
        {icon.emoji}
      </span>
    );
  }
  if (icon.kind === "monogram") {
    return <ProjectMonogram text={icon.text} color={icon.color} className={props.className} />;
  }
  const LucideIcon = lucideIconByName(icon.name);
  const colorClassName = projectIconColorClassName(icon.color);
  return LucideIcon ? (
    createElement(LucideIcon, {
      className: cn(props.className, colorClassName),
      "aria-hidden": true,
    })
  ) : (
    <ListTreeIcon className={props.className} />
  );
}

export function SidebarThreadGroupHeading(props: {
  group: ThreadGroup;
  count: number;
  tint: ProjectIconColor | undefined;
}) {
  return (
    <li
      className={cn(
        "relative flex h-8 list-none items-center gap-1.5 px-2 pt-1 text-xs font-medium text-sidebar-foreground",
        props.tint &&
          cn(
            "isolate before:absolute before:inset-x-0 before:top-1 before:bottom-0 before:-z-10 before:rounded-t-md",
            projectIconTintClassName(props.tint),
          ),
      )}
    >
      <ThreadGroupGlyph icon={props.group.icon} className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{props.group.name}</span>
      <span className="shrink-0 text-sidebar-muted-foreground">{props.count}</span>
    </li>
  );
}
