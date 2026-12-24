import {
  EnvironmentId,
  type LocalComponentAction,
  type LocalComponentStatus,
} from "@raylane/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { environmentCatalog } from "~/connection/catalog";
import { connectPairing } from "~/connection/onboarding";
import type { EnvironmentPresentation } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { parseRemotePairingFields } from "./ConnectionsSettings.logic";
import { SettingsRow } from "./settingsLayout";

type Props = {
  readonly compact?: boolean;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
};

export function LocalServerControls(props: Props) {
  const manage = window.desktopBridge?.manageLocalComponent;
  return manage ? <Controls {...props} manage={manage} /> : null;
}

function Controls({
  environments,
  compact,
  manage,
}: Props & {
  readonly manage: (action: LocalComponentAction) => Promise<LocalComponentStatus>;
}) {
  const gt = useGT();
  const [value, setValue] = useState<LocalComponentStatus | null>(null);
  const [actionFailed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const failed = actionFailed || unavailable;
  const [working, setWorking] = useState(false);
  const generation = useRef(0);
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const retry = useAtomCommand(environmentCatalog.retryNow);
  const enable = useAtomCommand(environmentCatalog.setEnabled);
  const saved = environments.find((env) => env.environmentId === value?.environmentId);

  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- The independent tray can change while this page is open.
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const at = generation.current;
      if (!working && !document.hidden) {
        try {
          const result = await manage("status");
          if (!disposed && at === generation.current) {
            setUnavailable(false);
            setValue(result);
          }
        } catch {
          if (!disposed && at === generation.current) {
            setValue(null);
            setUnavailable(true);
          }
        }
      }
      if (!disposed) timer = setTimeout(refresh, 5000);
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [manage, working]);

  const apply = async (action: LocalComponentAction) => {
    if (working) return;
    generation.current++;
    setWorking(true);
    setFailed(false);
    try {
      const { pairUrl, ...status } = await manage(action);
      setUnavailable(false);
      setValue(status);
      if (action === "pair" && pairUrl && status.environmentId) {
        const result = await pair({
          ...parseRemotePairingFields({ host: pairUrl, pairingCode: "" }),
          expectedEnvironmentId: EnvironmentId.make(status.environmentId),
        });
        if (result._tag === "Failure") setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
    }
  };
  const labels = {
    ready: gt("Running"),
    busy: gt("Work in progress"),
    waiting: gt("Waiting for work to finish"),
    stopped: gt("Stopped"),
    starting: gt("Starting…"),
    stopping: gt("Stopping…"),
    external: gt("Another Server owns this location. Use a pairing link."),
    unknown: gt("Cannot verify the Server. Check its tray or connect remotely."),
    failed: gt("Server failed to start. Check its logs or retry."),
    missing: gt("Run setup and select Server to add it here."),
  };
  const active = value?.state === "ready" || value?.state === "busy";
  const canStart =
    value?.state === "stopped" || value?.state === "failed" || value?.state === "unknown";
  const detail = (
    <div className="min-w-0 space-y-1 text-xs text-muted-foreground" role="status">
      <div className="break-words">
        {value ? labels[value.state] : gt("Checking local Server…")}
      </div>
      {value?.origin ? (
        <div className="break-all tabular-nums">
          {value.origin} · {value.serverVersion}
        </div>
      ) : null}
      {value?.running !== undefined && (value.state === "busy" || value.state === "waiting") ? (
        <div>
          {gt("{running} running · {queued} queued · {approvals} approvals", {
            running: value.running,
            queued: value.queued,
            approvals: value.approvals,
          })}
        </div>
      ) : null}
      {failed ? (
        <div role="alert" className="text-destructive">
          {gt("Check the Server tray or use a pairing link.")}
        </div>
      ) : null}
    </div>
  );
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {canStart ? (
        <Button size="sm" disabled={working} onClick={() => void apply("start")}>
          <T>Start local Server</T>
        </Button>
      ) : null}
      {active && !saved ? (
        <Button size="sm" disabled={working} onClick={() => void apply("pair")}>
          <T>Pair local Server</T>
        </Button>
      ) : null}
      {active &&
      saved &&
      saved.connection.phase !== "connected" &&
      saved.connection.phase !== "connecting" ? (
        <Button
          size="sm"
          disabled={working}
          onClick={() => {
            if (saved.entry.enabled) void retry(saved.environmentId);
            else void enable({ environmentId: saved.environmentId, enabled: true });
          }}
        >
          <T>Reconnect</T>
        </Button>
      ) : null}
      {active && !compact ? (
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={working}
            onClick={() => void apply("restart")}
          >
            <T>Restart</T>
          </Button>
          <Button variant="outline" size="sm" disabled={working} onClick={() => void apply("stop")}>
            <T>Stop</T>
          </Button>
        </>
      ) : null}
      {value?.state === "waiting" ? (
        <Button size="sm" disabled={working} onClick={() => void apply("cancel")}>
          <T>Cancel pending stop</T>
        </Button>
      ) : null}
      {failed ? (
        <Button size="sm" variant="outline" disabled={working} onClick={() => void apply("status")}>
          <T>Retry</T>
        </Button>
      ) : null}
    </div>
  );
  const title = gt("Local Server");
  if (compact)
    return (
      <div className="flex w-full flex-wrap items-center justify-between gap-3 border-b border-border pb-3 text-left">
        <div className="min-w-0">
          <div className="text-sm font-medium">{title}</div>
          {detail}
        </div>
        {actions}
      </div>
    );
  const loginClient = gt("Start Client at sign-in");
  const loginServer = gt("Start Server at sign-in");
  const stop = gt("Stop the Server I started when I quit Client");
  const launch = gt("Default shortcut");
  const choices = { both: gt("Start both"), ask: gt("Ask each time"), client: gt("Client only") };
  return (
    <>
      <SettingsRow title={title} description={detail} control={actions} />
      {value?.installed ? (
        <>
          <SettingsRow
            title={launch}
            control={
              <Select
                value={value.launch}
                onValueChange={(next) => {
                  if (next) void apply(next);
                }}
                disabled={working}
              >
                <SelectTrigger size="sm" aria-label={launch}>
                  <SelectValue>{(choice: keyof typeof choices) => choices[choice]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {(["both", "ask", "client"] as const).map((option) => (
                    <SelectItem key={option} value={option}>
                      {choices[option]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={stop}
            description={gt(
              "Closing the window leaves Server running. Existing servers are unaffected.",
            )}
            control={
              <Switch
                aria-label={stop}
                disabled={working}
                checked={value.stopOnQuit}
                onCheckedChange={(on) => void apply(on ? "stop-on-quit" : "keep")}
              />
            }
          />
        </>
      ) : null}
      {value ? (
        <SettingsRow
          title={loginClient}
          control={
            <Switch
              aria-label={loginClient}
              checked={value.signInClient}
              disabled={working}
              onCheckedChange={(on) => void apply(on ? "client-login-on" : "client-login-off")}
            />
          }
        />
      ) : null}
      {value?.installed ? (
        <SettingsRow
          title={loginServer}
          control={
            <Switch
              aria-label={loginServer}
              checked={value.signInServer}
              disabled={working}
              onCheckedChange={(on) => void apply(on ? "server-login-on" : "server-login-off")}
            />
          }
        />
      ) : null}
    </>
  );
}
