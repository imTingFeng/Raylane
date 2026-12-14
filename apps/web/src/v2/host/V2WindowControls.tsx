import { useGT } from "gt-react";
import { Maximize2Icon, MinusIcon, XIcon } from "lucide-react";
import type { V2HostBridge } from "./useV2Host";

export function V2WindowControls({
  windowControl,
}: {
  readonly windowControl: NonNullable<V2HostBridge["windowControl"]>;
}) {
  const gt = useGT();
  return (
    <div
      className="fixed top-0 right-0 z-40 flex h-[30px] w-[138px] items-stretch [-webkit-app-region:no-drag]"
      data-v2-win-controls="true"
    >
      <button
        type="button"
        className="grid w-[46px] place-items-center text-foreground hover:bg-muted data-[action=close]:hover:bg-destructive data-[action=close]:hover:text-white"
        data-action="minimize"
        aria-label={gt("Minimize")}
        onClick={() => void windowControl("minimize")}
      >
        <MinusIcon size={10.5} strokeWidth={2} />
      </button>
      <button
        type="button"
        className="grid w-[46px] place-items-center text-foreground hover:bg-muted data-[action=close]:hover:bg-destructive data-[action=close]:hover:text-white"
        data-action="maximize"
        aria-label={gt("Maximize")}
        onClick={() => void windowControl("toggle-maximize")}
      >
        <Maximize2Icon size={9.5} strokeWidth={2} />
      </button>
      <button
        type="button"
        className="grid w-[46px] place-items-center text-foreground hover:bg-muted data-[action=close]:hover:bg-destructive data-[action=close]:hover:text-white"
        data-action="close"
        aria-label={gt("Close")}
        onClick={() => void windowControl("close")}
      >
        <XIcon size={10.5} strokeWidth={2} />
      </button>
    </div>
  );
}
