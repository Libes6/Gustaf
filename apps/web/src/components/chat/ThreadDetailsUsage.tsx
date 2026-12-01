import {
  createChange,
  createReorder,
  definePrimitive,
  type ReorderDraft,
  type ReorderMessage,
} from "@ui-sdk/core";
import { createParts } from "@ui-sdk/react/primitive";
import { GripVerticalIcon } from "lucide-react";
import type {
  EnvironmentId,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { type LimitPace, type LimitPoolWindow, paceOf } from "@t3tools/shared/usageLimits";
import {
  displayedPercent,
  paceDisplayPercent,
  windowDisplayPercent,
} from "@t3tools/shared/usageLimitsDisplay";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { useId, useState, type ReactNode } from "react";

import {
  persistClientSettingsUpdate,
  useClientSettings,
  usePrimarySettings,
} from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Checkbox } from "../ui/checkbox";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  nextPoolReset,
  poolSources,
  quotaNameKey,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "./ThreadDetailsUsage.logic";

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly contextWindow: ContextWindowSnapshot | null;
}

type UsageTone = "error" | "warning" | null;

function limitTone(left: number): UsageTone {
  if (left <= 10) return "error";
  if (left <= 20) return "warning";
  return null;
}

export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  model,
  providers,
  sources,
}: Omit<ThreadDetailsUsageInput, "contextWindow"> & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const scope = JSON.stringify([environmentId, providerInstanceId]);
  const order = useClientSettings((settings) => settings.threadDetailsQuotaOrder[scope]);
  const hidden = useClientSettings((settings) => settings.threadDetailsHiddenQuotas);
  const names = useClientSettings((settings) => settings.threadDetailsQuotaNames);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);
  const notice = resolved?.kind === "instance" ? limitsNotice(resolved.limits, m) : null;
  const scopedKey = (kind: "instance" | "pool" | "http", id: string) =>
    quotaNameKey(environmentId, providerInstanceId, kind, id);
  const rows = [
    ...(resolved?.kind === "pool"
      ? resolved.windows.map((window) => ({
          kind: "pool" as const,
          key: scopedKey("pool", window.id),
          window,
        }))
      : resolved?.kind === "instance" && !notice
        ? resolved.limits.windows.map((window) => ({
            kind: "window" as const,
            key: scopedKey("instance", window.id),
            window,
            accountLabel: resolved.limits.displayOnly
              ? resolved.limits.stale
                ? gt("Antigravity CLI account · Last report")
                : gt("Antigravity CLI account")
              : undefined,
          }))
        : []),
    ...quotas.map((quota) => ({
      ...quota,
      kind: "window" as const,
      key: scopedKey("http", quota.key),
    })),
  ];
  if (!resolved && rows.length === 0) return null;
  const orderedRows = orderQuotaRows(rows, order);
  const visibleRows = orderedRows.filter((row) => !hidden.includes(row.key));

  return (
    <ThreadDetailsSection
      headingId="thread-details-usage-heading"
      title={gt("Usage limits")}
      showHeading={rows.length > 0}
      actions={
        rows.length > 0 ? (
          <QuotaNamesDialog
            key={scope}
            scope={scope}
            rows={orderedRows}
            names={names}
            hidden={hidden}
          />
        ) : null
      }
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        {notice && rows.length === 0 ? (
          <UsageRow
            label={gt("Limits", { $context: "usage limits row label" })}
            fill={null}
            tone={null}
            value={gt("Unavailable")}
            tooltip={<span className="text-foreground">{notice}</span>}
            opensUsage
          />
        ) : null}
        {rows.length > 0 && visibleRows.length === 0 ? (
          <span className="col-span-3 px-2.5 text-muted-foreground">
            {gt("All limits are hidden")}
          </span>
        ) : null}
        {visibleRows.map((row) =>
          row.kind === "pool" ? (
            <PoolRow
              key={row.key}
              window={{ ...row.window, label: names[row.key] || row.window.label }}
              now={now}
            />
          ) : (
            <LimitRow
              key={row.key}
              window={{ ...row.window, label: names[row.key] || row.window.label }}
              now={now}
              accountLabel={row.accountLabel}
            />
          ),
        )}
      </div>
    </ThreadDetailsSection>
  );
}

type EditableQuota = {
  readonly key: string;
  readonly window: { readonly label: string };
  readonly accountLabel?: string | undefined;
};

function orderQuotaRows<T extends EditableQuota>(rows: readonly T[], order?: readonly string[]) {
  if (!order?.length) return rows;
  const remaining = new Map(rows.map((row) => [row.key, row]));
  const ordered = order.flatMap((key) => {
    const row = remaining.get(key);
    remaining.delete(key);
    return row ? [row] : [];
  });
  return [...ordered, ...remaining.values()];
}

function QuotaNamesDialog({
  scope,
  rows,
  names,
  hidden,
}: {
  readonly scope: string;
  readonly rows: readonly EditableQuota[];
  readonly names: Readonly<Record<string, string>>;
  readonly hidden: readonly string[];
}) {
  const gt = useGT();
  const reorderHelpId = useId();
  const [open, setOpen] = useState(false);
  const [draftOrder, setDraftOrder] = useState<string[] | null>(null);
  const orderedRows = orderQuotaRows(rows, draftOrder ?? undefined);
  const ids = orderedRows.map((row) => row.key);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return;
        setSaveFailed(false);
        if (next) setDraftOrder(null);
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="xs" />}>
        {gt("Customize limits")}
      </DialogTrigger>
      <DialogPopup>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            if (saving) return;
            const changes = rows.flatMap(({ key, window }) => {
              const value = values.get(key);
              if (typeof value !== "string" || value === (names[key] ?? "")) return [];
              const name = value.trim();
              return [{ key, name: name === window.label ? "" : name }];
            });
            const visibilityChanges = rows.flatMap(({ key }) => {
              if (!values.has(`visibility:${key}`)) return [];
              const hide = !values.has(`shown:${key}`);
              return hide === hidden.includes(key) ? [] : [{ key, hide }];
            });
            if (changes.length === 0 && visibilityChanges.length === 0 && !draftOrder) {
              setOpen(false);
              return;
            }
            setSaving(true);
            setSaveFailed(false);
            void persistClientSettingsUpdate((current) => {
              const next = { ...current.threadDetailsQuotaNames };
              for (const { key, name } of changes) {
                if (name) next[key] = name;
                else delete next[key];
              }
              const nextHidden = new Set(current.threadDetailsHiddenQuotas);
              for (const { key, hide } of visibilityChanges) {
                if (hide) nextHidden.add(key);
                else nextHidden.delete(key);
              }
              const previousOrder = current.threadDetailsQuotaOrder[scope] ?? [];
              const currentIds = new Set(ids);
              const reordered = [...ids];
              const nextOrder = previousOrder.map((key) =>
                currentIds.has(key) ? (reordered.shift() ?? key) : key,
              );
              return {
                ...current,
                threadDetailsQuotaNames: next,
                threadDetailsHiddenQuotas: [...nextHidden],
                threadDetailsQuotaOrder: draftOrder
                  ? { ...current.threadDetailsQuotaOrder, [scope]: [...nextOrder, ...reordered] }
                  : current.threadDetailsQuotaOrder,
              };
            }).then(
              () => {
                setSaving(false);
                setOpen(false);
              },
              () => {
                setSaving(false);
                setSaveFailed(true);
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt("Customize limits")}</DialogTitle>
            <DialogDescription>
              {gt(
                "Changes apply to this card on this device. Clear a name to restore the original.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <p id={reorderHelpId} className="sr-only">
              {gt(
                "Use Up and Down to reorder, or press Space to pick up and drop. Press Escape to cancel a move.",
              )}
            </p>
            <QuotaOrder.Root
              value={ids}
              onValueChange={setDraftOrder}
              onKeyDown={(event) => {
                // UI SDK cancels the native event; Base UI listens to React's bubbling event.
                if (event.key === "Escape" && event.defaultPrevented) event.stopPropagation();
              }}
            >
              {({ value, moving, announcement }) => (
                <>
                  <ul className="space-y-3">
                    {orderQuotaRows(rows, moving?.order ?? value).map((row) => (
                      <QuotaEditorRow
                        key={row.key}
                        row={row}
                        name={names[row.key]}
                        shown={!hidden.includes(row.key)}
                        disabled={saving}
                        reorderHelpId={reorderHelpId}
                      />
                    ))}
                  </ul>
                  <div role="status" aria-atomic="true" className="sr-only">
                    {announcement
                      ? gt(
                          "{action, select, grab {Picked up {label}, position {position} of {total}.} cancel {Move canceled. {label}, position {position} of {total}.} drop {Dropped {label}, position {position} of {total}.} other {{label}, position {position} of {total}.}}",
                          {
                            action: announcement.type,
                            label: announcement.label,
                            position: announcement.position,
                            total: announcement.total,
                          },
                        )
                      : null}
                  </div>
                </>
              )}
            </QuotaOrder.Root>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost" />}>
              {gt("Cancel")}
            </DialogClose>
            {saveFailed ? (
              <span role="alert" className="text-sm text-error-foreground">
                {gt("Could not save limit settings.")}
              </span>
            ) : null}
            <Button type="submit" disabled={saving}>
              {gt("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

interface QuotaOrderState {
  value: string[];
  moving: ReorderDraft | null;
  announcement: ReorderMessage | null;
}

const quotaOrder = definePrimitive({
  name: "quota-order",
  options: { value: "list", onValueChange: "callback" },
  state: ({
    value,
  }: {
    value: string[];
    onValueChange: (value: string[]) => void;
  }): QuotaOrderState => ({
    value,
    moving: null,
    announcement: null,
  }),
  sync: ({ value }) => ({ value }),
  api: (context) => {
    const change = createChange(context);
    const reorder = createReorder(context, {
      slot: "item",
      key: "value",
      draft: "moving",
      preview: true,
      label: (key) => context.props<{ value: string; label: string }>("item", key)?.label,
      set: (value, details) => change("value", value, details),
      message: (announcement) => {
        // The dialog hides live regions attached to the document body.
        context.store.set({ announcement });
        return "";
      },
    });
    return {
      reorder,
      moveBy(key: string, direction: number) {
        const { value } = context.store.get();
        const index = value.indexOf(key) + direction;
        if (index >= 0 && index < value.length) reorder.move(key, index);
      },
    };
  },
  slots: (slot) => ({
    root: slot<{}, QuotaOrderState>({ state: (state) => state }),
    item: slot<{ value: string; label: string }>({
      props: { value: "string", label: "string" },
      attrs: ({ moving }, { key }) => ({
        "data-dragging": moving?.pointer && moving.key === key ? "" : undefined,
      }),
      bind: (element, part) => part.api.reorder.bind(element, part),
    }),
    handle: slot<{ value: string }>({
      props: { value: "string" },
      attrs: ({ moving }, { key }) => ({ "aria-pressed": String(moving?.key === key) }),
      on: {
        pointerdown: (event, { api, key }) => api.reorder.pointerdown(event, key),
        keydown: (event, { api, key }) => {
          if (api.reorder.keydown(event, key)) return;
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          api.moveBy(key, event.key === "ArrowUp" ? -1 : 1);
        },
      },
    }),
  }),
});

const QuotaOrder = createParts(quotaOrder, { root: "div", item: "li", handle: "button" });

function QuotaEditorRow({
  row,
  name,
  shown,
  disabled,
  reorderHelpId,
}: {
  readonly row: EditableQuota;
  readonly name: string | undefined;
  readonly shown: boolean;
  readonly disabled: boolean;
  readonly reorderHelpId: string;
}) {
  const gt = useGT();
  const label = row.accountLabel ? `${row.accountLabel} · ${row.window.label}` : row.window.label;
  return (
    <QuotaOrder.Item
      value={row.key}
      label={label}
      className="relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 rounded-md data-drag-preview:bg-popover! data-dragging:opacity-40"
    >
      <QuotaOrder.Handle
        value={row.key}
        render={<Button variant="ghost" size="icon" />}
        type="button"
        className="row-span-2 touch-none cursor-grab"
        aria-label={gt("Move {limit}", { limit: label })}
        disabled={disabled}
        aria-keyshortcuts="ArrowUp ArrowDown Space Enter"
        aria-describedby={reorderHelpId}
      >
        <GripVerticalIcon />
      </QuotaOrder.Handle>
      <label className="grid gap-1.5 text-sm">
        <span>{label}</span>
        <Input
          name={row.key}
          defaultValue={name}
          placeholder={row.window.label}
          maxLength={80}
          readOnly={disabled}
        />
      </label>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input type="hidden" name={`visibility:${row.key}`} value="1" />
        <Checkbox
          name={`shown:${row.key}`}
          defaultChecked={shown}
          disabled={disabled}
          aria-label={gt("Show {limit}", { limit: label })}
        />
        {gt("Show in card")}
      </label>
    </QuotaOrder.Item>
  );
}

/** The thread's context window. The bar fills as context is used; the tick marks auto-compaction. */
export function ThreadDetailsContext({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens !== null && usage.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const threshold = usage.autoCompactThreshold ?? null;
  const tick =
    maxTokens !== null && threshold !== null && threshold > 0 && threshold < maxTokens
      ? (threshold / maxTokens) * 100
      : null;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens);
  return (
    <ThreadDetailsSection
      headingId="thread-details-context-heading"
      title={gt("Context window")}
      showHeading={false}
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt("Context", { $context: "context window row label" })}
          fill={used}
          tone={used === null ? null : used >= 90 ? "error" : used >= 80 ? "warning" : null}
          tick={tick}
          muted
          value={
            maxTokens !== null
              ? `${usedTokens} / ${formatContextWindowTokens(maxTokens)}`
              : usedTokens
          }
          ariaValue={
            used !== null
              ? gt("{used}% used", { used })
              : gt("{usedTokens} tokens used", { usedTokens })
          }
          tooltip={
            <>
              <span className="text-foreground">
                {used !== null
                  ? gt("Context: {used}% used", { used })
                  : gt("Context: {usedTokens} tokens used", { usedTokens })}
              </span>
              {maxTokens !== null ? (
                <span className="text-muted-foreground">
                  {gt("{used} of {max} tokens", {
                    used: usage.usedTokens.toLocaleString(locale),
                    max: maxTokens.toLocaleString(locale),
                  })}
                </span>
              ) : null}
              {threshold !== null && threshold > 0 ? (
                <span className="text-muted-foreground">
                  {formatContextWindowCompactionMessage(threshold, m)}
                </span>
              ) : null}
            </>
          }
        />
      </div>
    </ThreadDetailsSection>
  );
}

function LimitRow({
  window,
  now,
  accountLabel,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly accountLabel?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const display = usePrimarySettings((settings) => settings.usageLimitsDisplay);
  const left = windowDisplayPercent(window, "remaining");
  const shown = windowDisplayPercent(window, display);
  const pace = paceOf(window, now);
  const windowShare = paceDisplayPercent(window, now, display);
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  return (
    <UsageRow
      label={window.label}
      fill={shown}
      tone={limitTone(left)}
      tick={windowShare}
      value={`${shown}%`}
      ariaValue={
        display === "used" ? gt("{used}% used", { used: shown }) : gt("{left}% left", { left })
      }
      opensUsage
      tooltip={
        <>
          <span className="text-foreground">
            {display === "used"
              ? gt("{label}: {used}% used", { label: window.label, used: shown })
              : gt("{label}: {left}% left", { label: window.label, left })}
          </span>
          {accountLabel ? <span className="text-muted-foreground">{accountLabel}</span> : null}
          {pace && windowShare !== null ? (
            <span className="text-muted-foreground">
              {m(PACE_LABEL[pace])} ·{" "}
              {display === "used"
                ? gt("{elapsed}% of the window elapsed", { elapsed: windowShare })
                : gt("{timeLeft}% of the window left", { timeLeft: windowShare })}
            </span>
          ) : null}
          {window.resetsAt && resetsAt > now ? (
            <span className="text-muted-foreground">
              {gt("Resets in {duration} · {time}", {
                duration: formatDuration(resetsAt - now, m),
                time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m),
              })}
            </span>
          ) : null}
        </>
      }
    />
  );
}

function PoolRow({ window, now }: { readonly window: LimitPoolWindow; readonly now: number }) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const display = usePrimarySettings((settings) => settings.usageLimitsDisplay);
  const left = window.remainingPercent;
  const shown = displayedPercent(left, display);
  const accounts = window.members.length;
  const from = poolSources(window);
  const sourceLabels = [...from.hubs, ...(from.signedIn ? [gt("Signed-in accounts")] : [])];
  const next = nextPoolReset(window, now);
  const resetsAt = next?.member.window.resetsAt;
  const reset =
    next && resetsAt
      ? {
          duration: formatDuration(next.at - now, m),
          time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m),
        }
      : null;
  return (
    <UsageRow
      label={window.label}
      fill={shown}
      tone={limitTone(left)}
      value={`${shown}%`}
      ariaValue={
        display === "used" ? gt("{used}% used", { used: shown }) : gt("{left}% left", { left })
      }
      opensUsage
      tooltip={
        <>
          <span className="text-foreground">
            {display === "used"
              ? accounts > 1
                ? gt("{label}: {used}% used across {accounts} accounts", {
                    label: window.label,
                    used: shown,
                    accounts,
                  })
                : gt("{label}: {used}% used", { label: window.label, used: shown })
              : accounts > 1
                ? gt("{label}: {left}% left across {accounts} accounts", {
                    label: window.label,
                    left,
                    accounts,
                  })
                : gt("{label}: {left}% left", { label: window.label, left })}
          </span>
          {window.pace ? (
            <span className="text-muted-foreground">{m(PACE_LABEL[window.pace])}</span>
          ) : null}
          {next && reset ? (
            <span className="text-muted-foreground">
              {accounts > 1
                ? gt("+{percent}% in {duration} · {time}", {
                    percent: next.restoresPercent,
                    ...reset,
                  })
                : gt("Resets in {duration} · {time}", reset)}
            </span>
          ) : null}
          {sourceLabels.length > 0 ? (
            <span className="text-muted-foreground">
              {gt("From {sources}", { sources: sourceLabels.join(", ") })}
            </span>
          ) : null}
        </>
      }
    />
  );
}

/** One label, hairline, and value row; the whole row opens the details tooltip. With `opensUsage` it links to the usage page. */
function UsageRow({
  label,
  fill,
  tone,
  tick = null,
  value,
  ariaValue = value,
  tooltip,
  muted = false,
  opensUsage = false,
}: {
  readonly label: string;
  /** Bar fill from 0 to 100. Null hides the bar. */
  readonly fill: number | null;
  readonly tone: UsageTone;
  /** A marker on the bar, from 0 to 100. */
  readonly tick?: number | null;
  readonly value: string;
  readonly ariaValue?: string;
  readonly tooltip: ReactNode;
  readonly muted?: boolean;
  readonly opensUsage?: boolean;
}) {
  const gt = useGT();
  const rowProps = {
    "aria-label": gt("{label}: {value}", { label, value: ariaValue }),
    className: cn(
      "col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
      opensUsage
        ? "group cursor-pointer active:bg-black/[0.06] dark:active:bg-white/[0.12]"
        : "cursor-default",
    ),
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          opensUsage ? <Link to="/usage" {...rowProps} /> : <div tabIndex={0} {...rowProps} />
        }
      >
        <span className="max-w-28 truncate text-muted-foreground group-hover:text-foreground">
          {label}
        </span>
        {fill !== null ? (
          <span className="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20">
            {fill > 0 ? (
              <span
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full",
                  tone === "error"
                    ? "bg-error"
                    : tone === "warning"
                      ? "bg-warning"
                      : muted
                        ? "bg-muted-foreground"
                        : "bg-foreground/80",
                )}
                style={{ width: `max(${fill}%, 6px)` }}
              />
            ) : null}
            {tick !== null ? (
              <span
                aria-hidden
                className="absolute -top-[3px] h-[9px] w-px -translate-x-1/2 bg-foreground/75"
                style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
              />
            ) : null}
          </span>
        ) : null}
        <span
          className={cn(
            // Text-only rows span the bar column so they never widen the shared value column.
            "text-end font-medium tabular-nums",
            fill === null && "col-span-2",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : fill === null
                  ? "text-muted-foreground"
                  : "text-foreground/80",
          )}
        >
          {value}
        </span>
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5">
          {tooltip}
          {opensUsage ? <span className="text-muted-foreground">{gt("Open usage")}</span> : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
