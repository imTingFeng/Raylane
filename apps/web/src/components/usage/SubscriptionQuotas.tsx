import {
  type EnvironmentId,
  type ServerProvider,
  type ServerProviderUsageWindow as QuotaWindow,
} from "@raylane/contracts";
import { normalizeProviderAccentColor } from "@raylane/client-runtime/state/provider-instance-display";
import { providersWithLimits } from "@raylane/shared/usageLimits";
import { formatResetsIn } from "@raylane/shared/usageLimitsCopy";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { useState, type MouseEvent } from "react";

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

const GPT_GREEN = "#10a37f";
const CLAUDE_ORANGE = "#d97757";
const GEMINI_BLUE = "#4285f4";

function ringColors(provider: ServerProvider, id: string): readonly string[] {
  if (provider.driver === "antigravity") {
    if (id.startsWith("3p-")) return [GPT_GREEN, CLAUDE_ORANGE];
    if (id.startsWith("claude-")) return [CLAUDE_ORANGE];
    if (id.startsWith("gpt-")) return [GPT_GREEN];
    return [GEMINI_BLUE];
  }
  if (provider.driver === "codex" || provider.driver === "openai") return [GPT_GREEN];
  if (provider.driver === "claudeAgent" || provider.driver === "anthropic") return [CLAUDE_ORANGE];
  return [normalizeProviderAccentColor(provider.accentColor) ?? "currentColor"];
}

function QuotaRing({
  windows,
  colors,
}: {
  readonly windows: readonly QuotaWindow[];
  readonly colors: readonly string[];
}) {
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
        // Split the remaining arc so both providers stay visible even on a nearly empty ring.
        const segment = (100 - window.usedPercent) / colors.length;
        return (
          <g key={window.id} data-quota-window={window.id}>
            <circle cx="10" cy="10" r={r} opacity="0.18" />
            {colors.map((color, index) => (
              <circle
                key={color}
                cx="10"
                cy="10"
                r={r}
                pathLength="100"
                stroke={color}
                strokeDasharray={`${segment} 100`}
                strokeDashoffset={-index * segment}
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function QuotaPlaceholder({
  failed,
  count,
  title,
  onMenu,
}: {
  readonly failed: boolean;
  readonly count: number;
  readonly title: string;
  readonly onMenu: (event: MouseEvent) => void;
}) {
  const gt = useGT();
  // Preserve only the layout. No account values survive a failed probe.
  const [lastCount, setLastCount] = useState(count);
  if (!failed && lastCount !== count) setLastCount(count);
  if (!failed) return null;
  const text = `${title} · ${gt("Unavailable")}`;
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={text}
        delay={150}
        onKeyDown={openContextMenuFromKeyboard}
        onContextMenu={onMenu}
        className="cursor-context-menu"
      >
        <span className="inline-flex gap-1">
          {Array.from({ length: count || lastCount || 1 }, (_, index) => (
            <svg
              key={index}
              data-quota-unavailable=""
              aria-hidden="true"
              viewBox="0 0 20 20"
              className="size-5 text-muted-foreground"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              opacity=".55"
            >
              <circle cx="10" cy="10" r="8.5" strokeDasharray="3 2" />
              <circle cx="10" cy="10" r="5.25" opacity=".65" />
            </svg>
          ))}
        </span>
      </TooltipTrigger>
      <TooltipPopup>{text}</TooltipPopup>
    </Tooltip>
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
    `raylane:quotas:hidden:${environmentId}`,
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
    const stale = limits.unavailable?.reason === "probeFailed";
    if (!windows.length && !extras.length && (!stale || limits.windows.length > 0)) return [];
    const pairs = pairWindows(windows);
    const groups = (stale ? [] : pairs).map((pair) => {
      const id = pair[0]!.id;
      const colors = ringColors(provider, id);
      const rows = pair.map((window) => {
        const left = rounded(100 - window.usedPercent);
        const caption = windowLabel(window);
        const period = caption.split(" · ").at(-1);
        const text =
          colors.length > 1
            ? `GPT + Claude · ${period}`
            : caption.includes(" · ")
              ? caption
              : `${label} · ${caption}`;
        return {
          window,
          text,
          caption,
          remaining: gt("{remaining}% left", { remaining: left }),
          tone: left <= 5 ? "text-error" : left <= 20 ? "text-warning" : undefined,
          reset: formatResetsIn(window, now, m),
        };
      });
      return { id, pair, colors, rows };
    });
    return (
      <div
        key={JSON.stringify([environmentId, provider.instanceId])}
        data-subscription-quota={provider.instanceId}
        className="inline-flex max-w-full flex-wrap items-center gap-1 border-l border-border pl-2 tabular-nums"
      >
        <span
          className="cursor-context-menu font-medium text-foreground/80"
          onContextMenu={(event) => void menu(event, [subscription])}
        >
          {label}
        </span>
        <QuotaPlaceholder
          failed={stale}
          count={pairs.length}
          title={title}
          onMenu={(event) => void menu(event, [subscription])}
        />
        {groups.length > 0 && (
          <Tooltip>
            {groups.map(({ id, pair, colors, rows }) => (
              <TooltipTrigger
                key={id}
                delay={150}
                aria-label={rows.map((row) => `${row.text} ${row.remaining}`).join(", ")}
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
                <QuotaRing windows={pair} colors={colors} />
              </TooltipTrigger>
            ))}
            <TooltipPopup>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-2 text-2xs tabular-nums">
                {groups.map(({ id, colors, rows }) => (
                  <div
                    key={id}
                    className="col-span-full grid grid-cols-subgrid items-center gap-y-1 py-1 not-first:border-t"
                  >
                    {rows.map(({ window, text, remaining, tone, reset }) => (
                      <div key={window.id} className="contents">
                        <span className="inline-flex items-center gap-1">
                          <span
                            aria-hidden="true"
                            className="size-2 shrink-0 rounded-full"
                            style={{
                              background:
                                colors.length === 1
                                  ? colors[0]
                                  : `linear-gradient(90deg, ${colors[0]} 40%, ${colors[1]} 60%)`,
                            }}
                          />
                          {text}
                        </span>
                        <span className={tone}>{remaining}</span>
                        <span className="text-muted-foreground">{reset}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </TooltipPopup>
          </Tooltip>
        )}
        {!stale &&
          extras.map((extra) => (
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
