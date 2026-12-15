import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { MonitorIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useEnvironments } from "~/state/environments";
import { V2ConnectionList } from "./V2ConnectionList";

function ConnectionDetails({ onNavigate }: { readonly onNavigate: () => void }) {
  const { environments } = useEnvironments();
  return (
    <>
      {environments.length > 0 ? (
        <V2ConnectionList environments={environments} />
      ) : (
        <div className="p-2 text-xs text-muted-foreground">
          <T>No computer connected</T>
        </div>
      )}
      <Button
        render={<Link to="/settings/$" params={{ _splat: "connections" }} />}
        size="sm"
        variant="ghost"
        onClick={onNavigate}
      >
        <T>Open Environments</T>
      </Button>
    </>
  );
}

export function V2ConnectionMenu() {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("Connect environment")}
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-(--ink-2) transition-colors hover:bg-(--row-hover) hover:text-(--ink)"
                />
              }
            >
              <MonitorIcon className="size-3.5" aria-hidden />
            </PopoverTrigger>
          }
        />
        <TooltipPopup side="top">
          <T>Connect environment</T>
        </TooltipPopup>
      </Tooltip>
      <PopoverPopup side="top" align="start" sideOffset={6} className="w-72">
        {open ? (
          <div className="flex flex-col gap-1">
            <ConnectionDetails onNavigate={() => setOpen(false)} />
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
