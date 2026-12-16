import {
  type EnvironmentId,
  type ServerProvider,
  type ServerProviderUsageWindow as QuotaWindow,
} from "@cobyte/contracts";
import { providersWithLimits } from "@cobyte/shared/usageLimits";
import { formatResetsIn } from "@cobyte/shared/usageLimitsCopy";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { GaugeIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { readLocalApi } from "../../localApi";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const HiddenQuotas = Schema.Array(Schema.String);
const names: Readonly<Record<string, string>> = {
  codex: "GPT",
  antigravity: "Gemini",
  claudeAgent: "Claude",
};

function rounded(value: number) {
  return Math.round(value * 10) / 10;
}

function formatBalance(value: string, compact: boolean) {
  const numeric = value.trim().replace(/,(?=\d{3}(?:,|\.|$))/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(numeric)) return value;
  const amount = Number(numeric);
  if (!Number.isFinite(amount)) return value;
  if (!compact) return String(rounded(amount));
  if (amount >= 100_000) return `${rounded(amount / 10_000)}w`;
  if (amount >= 1_000) return `${rounded(amount / 1_000)}k`;
  return String(rounded(amount));
}

function windowLabel(window: QuotaWindow) {
  if (window.kind === "session" && window.windowDurationMins === 300) {
    return window.label === "Session" ? "5h" : window.label.replace(/5-hour$/, "5h");
  }
  return window.label.replace(/Weekly$/, "7d");
}

// Gemini families can arrive interleaved or lack one period. Never join two families by position.
function pairWindows(windows: readonly QuotaWindow[]) {
  const pairs: QuotaWindow[][] = [];
  const families = new Map<string, QuotaWindow[]>();
  for (const window of windows) {
    if (window.kind !== "session" && window.kind !== "weekly") {
      pairs.push([window]);
      continue;
    }
    const family =
      window.id.match(/^(.+)-(?:5h|weekly)$/)?.[1] ??
      window.modelIds?.join(",") ??
      window.label.split(" · ").slice(0, -1).join(" · ");
    let pair = families.get(family);
    if (!pair || pair.some((entry) => entry.kind === window.kind)) {
      pair = [];
      pairs.push(pair);
      families.set(family, pair);
    }
    if (window.kind === "session") pair.unshift(window);
    else pair.push(window);
  }
  return pairs;
}

function ringColor(window: QuotaWindow) {
  const left = 100 - window.usedPercent;
  if (left <= 5) return "text-error";
  if (left <= 20) return "text-warning";
  return window.kind === "weekly"
    ? "text-indigo-500 dark:text-indigo-400"
    : "text-teal-600 dark:text-teal-400";
}

function QuotaRing({ windows }: { readonly windows: readonly QuotaWindow[] }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="size-5 -rotate-90"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      {windows.map((window) => {
        const r = window.kind === "weekly" ? 5.25 : 8.5;
        return (
          <g key={window.id} data-quota-window={window.id}>
            <circle cx="10" cy="10" r={r} opacity="0.18" />
            <circle
              cx="10"
              cy="10"
              r={r}
              pathLength="100"
              strokeDasharray={`${100 - window.usedPercent} 100`}
              className={ringColor(window)}
            />
          </g>
        );
      })}
    </svg>
  );
}

export function SubscriptionQuotas({
  environmentId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [hidden, setHidden] = useLocalStorage(
    `cobyte:quotas:hidden:${environmentId}`,
    [],
    HiddenQuotas,
  );
  const direct = providersWithLimits(providers).filter(
    (p) =>
      !p.auth.endpoint &&
      p.auth.type !== "customEndpoint" &&
      p.usageLimits?.unavailable?.reason !== "unsupported",
  );

  async function menu(event: MouseEvent, items: readonly { id: string; label: string }[]) {
    event.preventDefault();
    event.stopPropagation();
    const selected = await readLocalApi()?.contextMenu.show(
      [
        ...items.map(({ id, label }) => ({ id, label: `${gt("Hide")} ${label}` })),
        { id: "all", label: gt("Show all") },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (selected === "all") setHidden([]);
    else if (selected && items.some((item) => item.id === selected))
      setHidden((prev) => [...prev, selected]);
  }

  const subscriptions = direct.flatMap((provider) => {
    const limits = provider.usageLimits;
    const key = JSON.stringify([provider.instanceId]);
    if (!limits || hidden.includes(key)) return [];
    const name =
      names[provider.driver] ?? limits.provider?.label ?? provider.displayName ?? provider.driver;
    const label = direct.some((other) => other !== provider && other.driver === provider.driver)
      ? (provider.displayName ?? provider.instanceId)
      : name;
    const subscription = { id: key, label };
    const title =
      provider.displayName && provider.displayName !== label
        ? `${label} · ${provider.displayName}`
        : label;
    const windowKey = (window: QuotaWindow) =>
      JSON.stringify([provider.instanceId, "window", window.id]);
    const windows = limits.windows.filter((window) => !hidden.includes(windowKey(window)));
    const credits = limits.extraCredits;
    const balance = credits?.spendControlReached
      ? gt("Limit reached")
      : credits?.unlimited
        ? "∞"
        : (credits?.balance ?? (credits?.hasCredits ? gt("Available") : null));
    const extras = [
      {
        id: `${key}:balance`,
        label: gt("Credits", { $context: "extra account credits row label" }),
        value: balance && formatBalance(balance, false),
        compact: balance && formatBalance(balance, true),
      },
      {
        id: `${key}:resets`,
        label: gt("Reset"),
        value: limits.resetCredits?.availableCount,
        compact: `↻${limits.resetCredits?.availableCount}`,
      },
    ].filter((extra) => extra.value != null && extra.value !== 0 && !hidden.includes(extra.id));
    if (!windows.length && !extras.length) return [];
    const stale = limits.unavailable?.reason === "probeFailed";
    return (
      <div
        key={key}
        data-subscription-quota={provider.instanceId}
        className="inline-flex max-w-full flex-wrap items-center gap-1 border-l border-border pl-2 tabular-nums"
      >
        <span
          className="cursor-context-menu font-medium text-foreground/80"
          onContextMenu={(event) => void menu(event, [subscription])}
        >
          {label}
        </span>
        {pairWindows(windows).map((pair) => {
          const rows = pair.map((window) => {
            const reset = formatResetsIn(window, now, m);
            const caption = windowLabel(window);
            return {
              window,
              caption,
              reset,
              left: gt("{remaining}% left", { remaining: rounded(100 - window.usedPercent) }),
            };
          });
          return (
            <Tooltip key={pair[0]!.id}>
              <TooltipTrigger
                delay={150}
                aria-label={`${title} · ${rows.map((row) => `${row.caption} ${row.left}`).join(", ")}`}
                className="cursor-context-menu"
                onKeyDown={openContextMenuFromKeyboard}
                onContextMenu={(event) =>
                  void menu(event, [
                    ...rows.map(({ window, caption }) => ({
                      id: windowKey(window),
                      label: caption,
                    })),
                    subscription,
                  ])
                }
              >
                <QuotaRing windows={pair} />
              </TooltipTrigger>
              <TooltipPopup>
                {rows.map(({ window, caption, left, reset }) => (
                  <div
                    key={window.id}
                    className="flex flex-wrap items-center gap-x-2 py-0.5 text-2xs tabular-nums"
                  >
                    <span className={ringColor(window)}>●</span>
                    <span>
                      {caption.startsWith(label + " · ") ? caption : `${label} · ${caption}`}
                    </span>
                    <span>{left}</span>
                    <span>{reset}</span>
                  </div>
                ))}
                {stale && <span>{gt("May be stale")}</span>}
              </TooltipPopup>
            </Tooltip>
          );
        })}
        {extras.map((extra) => (
          <Tooltip key={extra.id}>
            <TooltipTrigger
              delay={150}
              className="cursor-context-menu"
              aria-label={`${title} · ${extra.label} ${extra.value}`}
              onKeyDown={openContextMenuFromKeyboard}
              onContextMenu={(event) => void menu(event, [extra, subscription])}
            >
              {extra.compact}
            </TooltipTrigger>
            <TooltipPopup>
              {title} · {extra.label} {extra.value}
              {stale && ` · ${gt("May be stale")}`}
            </TooltipPopup>
          </Tooltip>
        ))}
      </div>
    );
  });
  if (subscriptions.length) return subscriptions;
  if (!hidden.length || !direct.length) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        data-subscription-quota=""
        aria-label={gt("Show all")}
        onClick={() => setHidden([])}
        onContextMenu={(event) => void menu(event, [])}
      >
        <GaugeIcon className="size-4" />
      </TooltipTrigger>
      <TooltipPopup>{gt("Show all")}</TooltipPopup>
    </Tooltip>
  );
}
