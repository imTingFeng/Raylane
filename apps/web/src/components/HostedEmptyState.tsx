import { Link } from "@tanstack/react-router";
import { T, Var } from "gt-react";
import { type ReactNode, useState } from "react";

import { APP_DISPLAY_NAME, APP_PRODUCT_NAME, DESKTOP_DOWNLOAD_URL } from "~/branding";
import { isElectron } from "../env";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
import { InstallRaylaneCommands } from "./InstallRaylaneCommands";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { AddEnvironmentDialog } from "./settings/AddEnvironmentDialog";
import { LocalServerControls } from "./settings/LocalServerControls";
import { V2ConnectionList } from "~/v2/directory/V2ConnectionList";
import { useEnvironments } from "~/state/environments";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

/** The client has no primary host. Pair here or restore a saved connection. */
export function HostedEmptyState() {
  const { environments } = useEnvironments();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mode = window.desktopBridge?.getLocalServerMode?.();
  const localEnvironmentOff = isLocalEnvironmentDisabled() && mode !== "client-only";
  const independent = mode === "service" || mode === "standalone";
  const hasSavedHosts = environments.length > 0;
  const addConnection = (
    <AddEnvironmentDialog
      open={open}
      routeTarget={null}
      error={error}
      savedEnvironments={environments.filter(
        (env) => env.entry.target._tag !== "PrimaryConnectionTarget",
      )}
      onOpenChange={setOpen}
      onErrorChange={setError}
      trigger={
        <Button size="sm">
          <T>Add pairing link</T>
        </Button>
      }
    />
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          <div className="flex items-center gap-2">
            {import.meta.env.MODE === "client" ? (
              <img src="/favicon-32x32.png" alt="" className="size-5" />
            ) : null}
            <span className="text-sm font-medium text-foreground md:text-muted-foreground/60">
              {APP_DISPLAY_NAME}
            </span>
          </div>
        </WorkspacePageHeader>

        <Empty className="flex-1 overflow-y-auto">
          <EmptyHeader>
            <EmptyTitle>
              {hasSavedHosts ? (
                <T>Not connected</T>
              ) : independent ? (
                <T>Pair the local server</T>
              ) : localEnvironmentOff ? (
                <T>This computer is off</T>
              ) : (
                <T>No computer connected</T>
              )}
            </EmptyTitle>
            {!hasSavedHosts ? (
              <EmptyDescription>
                {independent ? (
                  <T>
                    A separate server is running on this computer. Pair it with `raylane pair` if
                    needed. Quitting <Var>{APP_PRODUCT_NAME}</Var> leaves it running.
                  </T>
                ) : localEnvironmentOff ? (
                  <T>Turn it back on, or connect a different computer.</T>
                ) : (
                  <T>
                    Your agents run on your computer. Start <Var>{APP_PRODUCT_NAME}</Var> there
                    first.
                  </T>
                )}
              </EmptyDescription>
            ) : null}
          </EmptyHeader>
          <EmptyContent>
            <LocalServerControls compact environments={environments} />
            {hasSavedHosts ? <V2ConnectionList environments={environments} /> : null}
            {hasSavedHosts || localEnvironmentOff || window.desktopBridge?.manageLocalComponent ? (
              <div className="flex flex-wrap justify-center gap-2">
                {addConnection}
                <Button
                  render={<Link to="/settings/$" params={{ _splat: "connections" }} />}
                  size="sm"
                  variant="outline"
                >
                  <T>Open Environments</T>
                </Button>
              </div>
            ) : (
              <ol className="w-full space-y-4 text-left">
                <SetupStep number={1}>
                  <RunOnComputer command="raylane pair" />
                </SetupStep>
                <SetupStep number={2}>{addConnection}</SetupStep>
              </ol>
            )}
          </EmptyContent>
        </Empty>
      </div>
    </SidebarInset>
  );
}

function SetupStep({
  number,
  children,
}: {
  readonly number: number;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span className="w-2 shrink-0 pt-1 text-muted-foreground">{number}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

function RunOnComputer({ command }: { readonly command: string }) {
  return (
    <>
      <p>
        <T>Run on your computer:</T>
      </p>
      <InstallRaylaneCommands command={command} className="mt-2" />
      <a
        className="mt-2 inline-block text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        href={DESKTOP_DOWNLOAD_URL}
        target="_blank"
        rel="noreferrer noopener"
      >
        <T>Or download the desktop app</T>
      </a>
    </>
  );
}
