import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ServerProvider } from "@raylane/contracts";
import { providersWithLimits } from "@raylane/shared/usageLimits";
import { useEffect } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

const minute = 60_000;
// A dock may mount the same environment multiple times. Keep the cooldown across thread switches.
const attempts = new Map<string, number>();

export function quotaRefreshRequest(provider: ServerProvider, now: number) {
  const limits = provider.usageLimits;
  if (
    !limits ||
    provider.auth.status !== "authenticated" ||
    provider.auth.endpoint ||
    provider.auth.type === "customEndpoint" ||
    limits.unavailable?.reason === "unsupported"
  )
    return;
  const age = now - Date.parse(limits.checkedAt);
  const failed = limits.unavailable?.reason === "probeFailed";
  // Older hosts renew the CLI's temporary Google session only when refreshing its catalog.
  const renew =
    failed &&
    provider.driver === "antigravity" &&
    /saved sign-in has expired|Antigravity token expired/.test(limits.unavailable?.message ?? "");
  const reset = limits.windows.some((w) => w.resetsAt && Date.parse(w.resetsAt) <= now);
  if (!renew && age < (failed ? 5 : reset ? 1 : 10) * minute) return;
  return { instanceId: provider.instanceId, ...(renew ? { refreshModels: true } : {}) };
}

export function useQuotaRefresh(
  environmentId: EnvironmentId,
  providers: readonly ServerProvider[] | undefined,
  enabled: boolean,
) {
  const permitted = useAtomValue(serverEnvironment.refreshProviders.permissionAtom(environmentId));
  const refresh = useStableCallback(
    useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: false }),
  );
  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- synchronize provider probes with browser visibility, connectivity and time
  useEffect(() => {
    if (!enabled || !permitted || !providers) return;
    const check = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      const now = Date.now();
      for (const [key, until] of attempts) if (until <= now) attempts.delete(key);
      for (const provider of providersWithLimits(providers)) {
        const input = quotaRefreshRequest(provider, now);
        if (!input) continue;
        const key = JSON.stringify([environmentId, provider.instanceId, input.refreshModels]);
        if (attempts.has(key)) continue;
        attempts.set(key, now + 5 * minute);
        void refresh({ environmentId, input });
      }
    };
    check();
    const timer = window.setInterval(check, minute);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [enabled, permitted, environmentId, providers, refresh]);
}
