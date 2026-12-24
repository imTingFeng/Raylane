import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Settings2Icon } from "lucide-react";

import { APP_BASE_NAME } from "~/branding";
import { SubscriptionQuotas } from "~/components/usage/SubscriptionQuotas";
import { useQuietThreadShells } from "~/state/entities";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { resolveModelBrand } from "./modelAccent";

function isActiveRuntimeStatus(status: string | undefined) {
  return (
    status === "preparing" || status === "queued" || status === "starting" || status === "running"
  );
}

export function RaylaneStatusBar() {
  const gt = useGT();
  const router = useRouter();
  const { environments } = useEnvironments();
  const primaryId = usePrimaryEnvironmentId();
  const providersByEnv = useEnvironmentProviders();
  const threads = useQuietThreadShells();

  const primary = environments.find((env) => env.environmentId === primaryId) ?? environments[0];
  const phase = primary?.connection.phase;
  const providers = primary ? providersByEnv.get(primary.environmentId) : undefined;

  const activeThreads = threads.filter(
    (thread) => thread.archivedAt === null && isActiveRuntimeStatus(thread.runtime?.status),
  );
  const activeBrands = [
    ...new Set(
      activeThreads.map((thread) =>
        resolveModelBrand({
          model: thread.modelSelection?.model,
          providerInstanceId: thread.providerInstanceId,
        }),
      ),
    ),
  ].slice(0, 3);

  return (
    <footer className="rl-status" data-raylane-status-bar="true">
      <span className="rl-status-item">
        <span className="rl-conn" data-phase={phase} aria-hidden />
        <span>
          {primary?.label ?? APP_BASE_NAME.replace(/ Client$/, "")} ·{" "}
          {phase === "connected"
            ? gt("Connected")
            : phase === "connecting" || phase === "reconnecting"
              ? gt("Connecting")
              : gt("Offline")}
        </span>
      </span>

      {activeThreads.length > 0 ? (
        <>
          <span className="rl-status-sep" aria-hidden />
          <span className="rl-status-item">
            <span className="rl-bars" aria-hidden>
              {activeBrands.map((brand) => (
                <i key={brand} data-brand={brand} />
              ))}
            </span>
            <span>
              {gt("Running")} · {activeThreads.length}
            </span>
          </span>
        </>
      ) : null}

      <div className="rl-status-right">
        {primary && providers ? (
          <SubscriptionQuotas environmentId={primary.environmentId} providers={providers} />
        ) : null}
        <button
          type="button"
          className="rl-status-btn"
          onClick={() => void router.navigate({ to: "/settings" })}
          aria-label={gt("Settings")}
        >
          <Settings2Icon size={13} aria-hidden />
        </button>
      </div>
    </footer>
  );
}
