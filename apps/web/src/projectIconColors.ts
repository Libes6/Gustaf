import type { ProjectIconColor, ProjectIconOverride } from "@t3tools/contracts";
import { msg } from "gt-react";

export const PROJECT_ICON_COLORS: ReadonlyArray<{
  readonly value: ProjectIconColor;
  readonly label: string;
  readonly className: string;
  readonly swatchClassName: string;
}> = [
  {
    value: "gray",
    label: msg("Gray", { $context: "colour name, project icon colour" }),
    className: "text-gray-600 dark:text-gray-400",
    swatchClassName: "bg-gray-500",
  },
  {
    value: "red",
    label: msg("Red", { $context: "colour name, project icon colour" }),
    className: "text-red-600 dark:text-red-400",
    swatchClassName: "bg-red-500",
  },
  {
    value: "orange",
    label: msg("Orange", { $context: "colour name, project icon colour" }),
    className: "text-orange-600 dark:text-orange-400",
    swatchClassName: "bg-orange-500",
  },
  {
    value: "amber",
    label: msg("Amber", { $context: "colour name, project icon colour" }),
    className: "text-amber-600 dark:text-amber-400",
    swatchClassName: "bg-amber-500",
  },
  {
    value: "yellow",
    label: msg("Yellow", { $context: "colour name, project icon colour" }),
    className: "text-yellow-600 dark:text-yellow-400",
    swatchClassName: "bg-yellow-500",
  },
  {
    value: "lime",
    label: msg("Lime", { $context: "colour name, project icon colour" }),
    className: "text-lime-600 dark:text-lime-400",
    swatchClassName: "bg-lime-500",
  },
  {
    value: "green",
    label: msg("Green", { $context: "colour name, project icon colour" }),
    className: "text-green-600 dark:text-green-400",
    swatchClassName: "bg-green-500",
  },
  {
    value: "emerald",
    label: msg("Emerald", { $context: "colour name, project icon colour" }),
    className: "text-emerald-600 dark:text-emerald-400",
    swatchClassName: "bg-emerald-500",
  },
  {
    value: "teal",
    label: msg("Teal", { $context: "colour name, project icon colour" }),
    className: "text-teal-600 dark:text-teal-400",
    swatchClassName: "bg-teal-500",
  },
  {
    value: "cyan",
    label: msg("Cyan", { $context: "colour name, project icon colour" }),
    className: "text-cyan-600 dark:text-cyan-400",
    swatchClassName: "bg-cyan-500",
  },
  {
    value: "sky",
    label: msg("Sky", { $context: "colour name, project icon colour" }),
    className: "text-sky-600 dark:text-sky-400",
    swatchClassName: "bg-sky-500",
  },
  {
    value: "blue",
    label: msg("Blue", { $context: "colour name, project icon colour" }),
    className: "text-blue-600 dark:text-blue-400",
    swatchClassName: "bg-blue-500",
  },
  {
    value: "indigo",
    label: msg("Indigo", { $context: "colour name, project icon colour" }),
    className: "text-indigo-600 dark:text-indigo-400",
    swatchClassName: "bg-indigo-500",
  },
  {
    value: "violet",
    label: msg("Violet", { $context: "colour name, project icon colour" }),
    className: "text-violet-600 dark:text-violet-400",
    swatchClassName: "bg-violet-500",
  },
  {
    value: "purple",
    label: msg("Purple", { $context: "colour name, project icon colour" }),
    className: "text-purple-600 dark:text-purple-400",
    swatchClassName: "bg-purple-500",
  },
  {
    value: "fuchsia",
    label: msg("Fuchsia", { $context: "colour name, project icon colour" }),
    className: "text-fuchsia-600 dark:text-fuchsia-400",
    swatchClassName: "bg-fuchsia-500",
  },
  {
    value: "pink",
    label: msg("Pink", { $context: "colour name, project icon colour" }),
    className: "text-pink-600 dark:text-pink-400",
    swatchClassName: "bg-pink-500",
  },
  {
    value: "rose",
    label: msg("Rose", { $context: "colour name, project icon colour" }),
    className: "text-rose-600 dark:text-rose-400",
    swatchClassName: "bg-rose-500",
  },
];

const PROJECT_ICON_COLOR_CLASSES = Object.fromEntries(
  PROJECT_ICON_COLORS.map(({ value, className }) => [value, className]),
) as Record<ProjectIconColor, string>;

export function projectIconColorClassName(color: ProjectIconColor): string {
  return PROJECT_ICON_COLOR_CLASSES[color];
}

const PROJECT_ICON_TINT_CLASSES = {
  gray: "before:bg-gray-500/8 dark:before:bg-gray-400/10",
  red: "before:bg-red-500/8 dark:before:bg-red-400/10",
  orange: "before:bg-orange-500/8 dark:before:bg-orange-400/10",
  amber: "before:bg-amber-500/8 dark:before:bg-amber-400/10",
  yellow: "before:bg-yellow-500/8 dark:before:bg-yellow-400/10",
  lime: "before:bg-lime-500/8 dark:before:bg-lime-400/10",
  green: "before:bg-green-500/8 dark:before:bg-green-400/10",
  emerald: "before:bg-emerald-500/8 dark:before:bg-emerald-400/10",
  teal: "before:bg-teal-500/8 dark:before:bg-teal-400/10",
  cyan: "before:bg-cyan-500/8 dark:before:bg-cyan-400/10",
  sky: "before:bg-sky-500/8 dark:before:bg-sky-400/10",
  blue: "before:bg-blue-500/8 dark:before:bg-blue-400/10",
  indigo: "before:bg-indigo-500/8 dark:before:bg-indigo-400/10",
  violet: "before:bg-violet-500/8 dark:before:bg-violet-400/10",
  purple: "before:bg-purple-500/8 dark:before:bg-purple-400/10",
  fuchsia: "before:bg-fuchsia-500/8 dark:before:bg-fuchsia-400/10",
  pink: "before:bg-pink-500/8 dark:before:bg-pink-400/10",
  rose: "before:bg-rose-500/8 dark:before:bg-rose-400/10",
} as const satisfies Record<ProjectIconColor, string>;

export function projectIconTintClassName(color: ProjectIconColor): string {
  return PROJECT_ICON_TINT_CLASSES[color];
}

/** The color behind a group, or undefined for no icon or an emoji, which have no color. */
export function groupIconColor(
  icon: ProjectIconOverride | null | undefined,
): ProjectIconColor | undefined {
  return icon && icon.kind !== "emoji" ? icon.color : undefined;
}
