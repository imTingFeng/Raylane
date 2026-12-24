import { connectionErrorText } from "@raylane/client-runtime/connection";
import { T, useMessages } from "gt-react";

import { savedBackendStatus } from "~/components/settings/SavedEnvironmentRows";
import { Button } from "~/components/ui/button";
import { environmentCatalog } from "~/connection/catalog";
import type { EnvironmentPresentation } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";

export function V2ConnectionList({
  environments,
}: {
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
}) {
  const resolve = useMessages();
  const retry = useAtomCommand(environmentCatalog.retryNow);
  const enable = useAtomCommand(environmentCatalog.setEnabled);
  return (
    <ul className="flex max-h-[45dvh] w-full flex-col gap-1 overflow-auto text-left">
      {environments.map((env) => {
        const { environmentId, connection } = env;
        const mode = env.serverConfig?.environment.runtimeMode;
        const unsupported = connection.phase === "unsupported";
        const status = savedBackendStatus(env, resolve);
        const detail = unsupported ? connectionErrorText(connection, resolve) : null;
        const canRetry =
          !unsupported &&
          connection.phase !== "connected" &&
          connection.phase !== "connecting" &&
          !(connection.phase === "reconnecting" && connection.awaitingApproval);
        return (
          <li key={environmentId} className="flex items-center justify-between gap-3 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium break-words">{env.label}</div>
              {mode ? (
                <div className="text-2xs text-muted-foreground">
                  {mode === "standalone" ? (
                    <T>Standalone server</T>
                  ) : mode === "service" ? (
                    <T>Background service</T>
                  ) : (
                    <T>Desktop server</T>
                  )}
                </div>
              ) : null}
              <div
                role="status"
                className={
                  unsupported || status.tone === "error"
                    ? "text-xs text-destructive break-words"
                    : "text-xs text-muted-foreground"
                }
              >
                {detail ?? status.text}
              </div>
            </div>
            {canRetry ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  if (env.entry.enabled) void retry(environmentId);
                  else void enable({ environmentId, enabled: true });
                }}
              >
                {env.entry.enabled ? <T>Reconnect</T> : <T>Switch on</T>}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
