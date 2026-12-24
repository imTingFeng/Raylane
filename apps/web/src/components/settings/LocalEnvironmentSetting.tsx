import { thrownErrorMessage } from "@raylane/client-runtime/errors";
import { m } from "~/i18n/messages";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

// Toggling relaunches desktop; the switch reflects startup state.
export function LocalEnvironmentSetting() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const setEnabled = window.desktopBridge?.setLocalEnvironmentEnabled;
  const [enabled] = useState(() => !isLocalEnvironmentDisabled());
  const [mode] = useState(() => window.desktopBridge?.getLocalServerMode?.());
  const setBackground = window.desktopBridge?.setKeepAliveOnClientExit;
  const background = mode === "background";
  const [changeBackground, setChangeBackground] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!setEnabled || mode === "client-only") return null;
  if (mode === "service" || mode === "standalone") {
    return (
      <SettingsRow
        {...searchableSetting("local-environment")}
        description={gt(
          "A separate server is running on this computer. Pair it with `raylane pair` if needed. Quitting Raylane leaves it running.",
        )}
      />
    );
  }

  const applyChange = async () => {
    setIsUpdating(true);
    setError(null);
    try {
      if (changeBackground && setBackground) {
        await setBackground(!background);
      } else {
        await setEnabled(!enabled);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? (thrownErrorMessage(cause, m) ?? cause.message)
          : gt("Couldn't change this setting."),
      );
      setIsUpdating(false);
    }
  };

  return (
    <>
      <SettingsRow
        {...searchableSetting("local-environment")}
        description={
          enabled
            ? gt(
                "Run agents on this computer. Turn off to use Raylane only with remote environments.",
              )
            : gt("Turned off. Agents only run in remote environments.")
        }
        control={
          <Switch
            checked={enabled}
            disabled={isUpdating}
            onCheckedChange={() => {
              setChangeBackground(false);
              setConfirmOpen(true);
            }}
            aria-label={gt("Local environment")}
          />
        }
      />
      {enabled && setBackground && (mode === "foreground" || mode === "background") ? (
        <SettingsRow
          title={gt("Keep server running on exit")}
          description={gt(
            "Keep local agents and terminals running when you quit Raylane. Reopen the app to reconnect.",
          )}
          control={
            <Switch
              checked={background}
              disabled={isUpdating}
              onCheckedChange={() => {
                setChangeBackground(true);
                setConfirmOpen(true);
              }}
              aria-label={gt("Keep server running on exit")}
            />
          }
        />
      ) : null}
      <AlertDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (isUpdating) return;
          setConfirmOpen(open);
          if (!open) setError(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {changeBackground
                ? background
                  ? gt("Stop the server on exit?")
                  : gt("Keep the server running on exit?")
                : enabled
                  ? gt("Turn off local environment?")
                  : gt("Turn on local environment?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {changeBackground
                ? gt(
                    "Raylane will restart the local server now. Running agents and terminals will stop. Finish active work first.",
                  )
                : enabled
                  ? gt(
                      "Raylane will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history, and remote environments are unaffected.",
                    )
                  : gt("Raylane will restart and start running a server on this computer again.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? <p className="px-6 pb-4 text-sm text-destructive">{error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogClose disabled={isUpdating} render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant={enabled ? "destructive" : "default"}
              disabled={isUpdating}
              onClick={() => void applyChange()}
            >
              {isUpdating ? (
                <>
                  <Spinner size="sm" />
                  <T>Restarting…</T>
                </>
              ) : changeBackground ? (
                gt("Restart and apply")
              ) : enabled ? (
                gt("Restart and turn off")
              ) : (
                gt("Restart and turn on")
              )}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
