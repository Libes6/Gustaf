import type { LucideIcon } from "lucide-react";
import { createElement, lazy } from "react";

export const LucideProjectIcon = lazy(() =>
  import("../lib/lucideIconByName").then(({ lucideIconByName }) => ({
    default: function LucideProjectIcon(props: {
      name: string;
      className: string;
      fallback: LucideIcon;
    }) {
      return createElement(lucideIconByName(props.name) ?? props.fallback, {
        className: props.className,
        "aria-hidden": true,
      });
    },
  })),
);
