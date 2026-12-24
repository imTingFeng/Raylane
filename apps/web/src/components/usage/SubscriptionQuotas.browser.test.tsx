import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@raylane/contracts";
import { GTProvider } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { readLocalApi } from "../../localApi";
import { SubscriptionQuotas } from "./SubscriptionQuotas";
import { quotaRefreshRequest } from "./useQuotaRefresh";

const checkedAt = "2026-01-01T00:00:00.000Z";
function quota(
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  usedPercent: number,
): ServerProviderUsageWindow {
  return {
    id,
    kind,
    usedPercent,
    label: id.startsWith("3p-")
      ? `Claude & GPT (shared) · ${kind === "session" ? "5-hour" : "Weekly"}`
      : id.startsWith("gemini-")
        ? `Gemini · ${kind === "session" ? "5-hour" : "Weekly"}`
        : kind === "session"
          ? "Session"
          : "Weekly",
    windowDurationMins: kind === "session" ? 300 : 10080,
    resetsAt: "2099-01-01T00:00:00.000Z",
  };
}
function provider(
  driver: string,
  windows: readonly ServerProviderUsageWindow[],
  balance?: string,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    skills: [],
    slashCommands: [],
    usageLimits: {
      checkedAt,
      windows,
      ...(balance ? { extraCredits: { balance, hasCredits: true } } : {}),
    },
  };
}
const gpt = provider(
  "codex",
  [quota("primary", "session", 17.653), quota("secondary", "weekly", 54)],
  "105789.76",
);
const gemini = provider("antigravity", [
  quota("gemini-weekly", "weekly", 60),
  quota("3p-5h", "session", 50),
  quota("gemini-5h", "session", 10),
  quota("3p-weekly", "weekly", 94),
]);
function bar(providers: readonly ServerProvider[], environment = "quota-test") {
  return (
    <GTProvider locale="en" translations={{ en: {} }}>
      <div className="flex items-center gap-2 p-8 pt-32 text-2xs text-muted-foreground">
        <SubscriptionQuotas environmentId={EnvironmentId.make(environment)} providers={providers} />
      </div>
    </GTProvider>
  );
}
it("pairs interleaved windows by family, with details only on hover", async () => {
  await using screen = await render(
    bar([
      gpt,
      gemini,
      { ...provider("relay", [], "1"), auth: { status: "authenticated", type: "customEndpoint" } },
      { ...provider("disabled", [], "1"), enabled: false },
    ]),
  );
  expect(screen.container.textContent).toBe("GPT10.6wGemini");
  const rings = screen.container.querySelectorAll("svg");
  expect(rings).toHaveLength(3);
  expect([...rings[1]!.querySelectorAll("g")].map((g) => g.dataset.quotaWindow)).toEqual([
    "gemini-5h",
    "gemini-weekly",
  ]);
  expect([...rings[2]!.querySelectorAll("g")].map((g) => g.dataset.quotaWindow)).toEqual([
    "3p-5h",
    "3p-weekly",
  ]);
  await userEvent.hover(screen.getByRole("button", { name: /GPT · 5h/ }));
  await expect.element(page.getByText("82.3% left")).toBeVisible();
  await expect.element(page.getByText("46% left")).toBeVisible();
  await expect.element(page.getByText(/resets in/).first()).toBeVisible();
  await userEvent.hover(screen.getByText("10.6w"));
  await expect.element(page.getByText(/105789\.8/)).toBeVisible();
});
it("shows the whole subscription from either ring and splits the remaining shared arc", async () => {
  await using screen = await render(
    bar([gpt, gemini, provider("claudeAgent", [quota("five_hour", "session", 30)])]),
  );
  const strokes = (id: string) => [
    ...screen.container.querySelectorAll(`[data-quota-window="${id}"] circle[stroke]`),
  ];
  const colors = (id: string) => strokes(id).map((arc) => arc.getAttribute("stroke"));
  expect(colors("primary")).toEqual(["#10a37f"]);
  expect(colors("five_hour")).toEqual(["#d97757"]);
  expect(colors("gemini-5h")).toEqual(["#4285f4"]);
  expect(colors("3p-5h")).toEqual([...colors("primary"), ...colors("five_hour")]);
  expect(strokes("3p-weekly").map((arc) => arc.getAttribute("stroke-dasharray"))).toEqual([
    "3 100",
    "3 100",
  ]);
  expect(strokes("3p-weekly")[1]?.getAttribute("stroke-dashoffset")).toBe("-3");
  for (const name of [/Gemini · 5h/, /GPT \+ Claude · 5h/]) {
    await userEvent.hover(screen.getByRole("button", { name }));
    for (const value of [90, 40, 50, 6]) {
      await expect.element(page.getByText(`${value}% left`, { exact: true })).toBeVisible();
    }
    await expect.element(page.getByText("GPT + Claude · 7d")).toBeVisible();
    await expect.element(page.getByText("82.3% left")).not.toBeInTheDocument();
    await userEvent.unhover(screen.getByRole("button", { name }));
    await expect.element(page.getByText("GPT + Claude · 7d")).not.toBeInTheDocument();
  }
});
it("keeps two incomplete Gemini families separate and abbreviates whole balances", async () => {
  await using screen = await render(
    bar([
      provider("antigravity", [
        quota("gemini-5h", "session", 0),
        quota("3p-weekly", "weekly", 100),
      ]),
      provider("codex", [], "100000"),
    ]),
  );
  expect(screen.container.querySelectorAll("svg")).toHaveLength(2);
  expect(screen.container.textContent).toBe("GeminiGPT10w");
});
it("keeps both gray placeholders on failure, then restores live values", async () => {
  const failed: ServerProvider = {
    ...gemini,
    usageLimits: { checkedAt, windows: [], unavailable: { reason: "probeFailed" } },
  };
  await using screen = await render(bar([gemini]));
  await screen.rerender(bar([failed]));
  expect(screen.container.querySelectorAll("[data-quota-unavailable]")).toHaveLength(2);
  await userEvent.hover(screen.getByRole("button", { name: "Gemini · Unavailable" }));
  await expect.element(page.getByText("Gemini · Unavailable")).toBeVisible();
  await screen.rerender(bar([failed], "cold"));
  expect(screen.container.querySelectorAll("[data-quota-unavailable]")).toHaveLength(1);
  await screen.rerender(bar([gemini]));
  expect(screen.container.querySelectorAll("[data-quota-unavailable]")).toHaveLength(0);
  expect(screen.container.querySelectorAll("[data-quota-window]")).toHaveLength(4);
});
it("renews an expired CLI session but uses ordinary status probes for stale limits", () => {
  const now = Date.parse(checkedAt);
  expect(quotaRefreshRequest(gemini, now)).toBeUndefined();
  expect(quotaRefreshRequest(gemini, now + 600000)).toEqual({ instanceId: gemini.instanceId });
  const expired: ServerProvider = {
    ...gemini,
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "probeFailed", message: "Antigravity's saved sign-in has expired." },
    },
  };
  expect(quotaRefreshRequest(expired, now)).toEqual({
    instanceId: gemini.instanceId,
    refreshModels: true,
  });
  expect(
    quotaRefreshRequest({ ...expired, auth: { status: "unauthenticated" } }, now),
  ).toBeUndefined();
  expect(
    quotaRefreshRequest(
      { ...expired, auth: { status: "authenticated", type: "customEndpoint" } },
      now,
    ),
  ).toBeUndefined();
});
it("keeps credit-only subscriptions and restores hidden items per environment", async () => {
  const account = provider("codex", [], "10000");
  const api = readLocalApi()!;
  using show = vi.spyOn(api.contextMenu, "show").mockImplementation(async (items) => items[0]!.id);
  await using screen = await render(bar([account], "hide-quotas"));
  await screen.getByText("10k").click({ button: "right" });
  await expect.element(screen.getByRole("button", { name: "Show all" })).toBeVisible();
  await screen.rerender(bar([account], "another-environment"));
  await expect.element(screen.getByText("10k")).toBeVisible();
  await screen.rerender(bar([account], "hide-quotas"));
  await screen.getByRole("button", { name: "Show all" }).click();
  await expect.element(screen.getByText("10k")).toBeVisible();
  expect(show).toHaveBeenCalledTimes(1);
});
it("hides a period independently, then the subscription, then restores both", async () => {
  const api = readLocalApi()!;
  using show = vi
    .spyOn(api.contextMenu, "show")
    .mockImplementationOnce(async (items) => items[0]!.id)
    .mockImplementationOnce(async (items) => items.at(-2)!.id)
    .mockResolvedValueOnce("all");
  await using screen = await render(bar([gpt, gemini], "hide-period"));
  await screen.getByRole("button", { name: /GPT · 5h/ }).click({ button: "right" });
  await expect.element(screen.getByRole("button", { name: /GPT · 7d/ })).toBeVisible();
  expect(screen.container.querySelector('[data-quota-window="primary"]')).toBeNull();
  await screen.getByRole("button", { name: /GPT · 7d/ }).click({ button: "right" });
  await expect.element(screen.getByText("GPT")).not.toBeInTheDocument();
  await screen.getByText("Gemini").click({ button: "right" });
  await expect.element(screen.getByRole("button", { name: /GPT · 5h/ })).toBeVisible();
  expect(show).toHaveBeenCalledTimes(3);
});
