import { useGT } from "gt-react";
import { FunnelIcon } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { timeRanges, type TimeRange } from "./sidebarScope";

export function SidebarViewControls({
  recent,
  onRecent,
  range,
  onRange,
  hidden,
  onRestore,
  onClear,
}: {
  readonly recent: boolean;
  readonly onRecent: (recent: boolean) => void;
  readonly range: TimeRange;
  readonly onRange: (range: TimeRange) => void;
  readonly hidden: ReadonlyArray<{ key: string; title: string }>;
  readonly onRestore: (key: string) => void;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const labels = {
    "5m": "5m",
    "15m": "15m",
    "1h": "1h",
    "4h": "4h",
    today: gt("Today"),
    week: gt("This week"),
    all: gt("All"),
  };
  const filtering = range !== "all";
  const active = filtering || hidden.length > 0;
  const ratio = (timeRanges.indexOf(range) + 1) / timeRanges.length;
  return (
    <>
      <div className="rl-view-tools">
        <button type="button" aria-pressed={!recent} onClick={() => onRecent(false)}>
          {gt("Projects")}
        </button>
        <button type="button" aria-pressed={recent} onClick={() => onRecent(true)}>
          {gt("Recent")}
        </button>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            data-scope-trigger=""
            aria-label={gt("Filter")}
            data-active={active || undefined}
          >
            <FunnelIcon aria-hidden size={13} />
            {active && (
              <svg className="rl-scope-progress" viewBox="0 0 24 24" aria-hidden>
                <circle
                  cx="12"
                  cy="12"
                  r="10.5"
                  pathLength="1"
                  strokeDasharray={String(ratio) + " 1"}
                />
              </svg>
            )}
          </PopoverTrigger>
          <PopoverPopup align="end" padding="compact" width="sm">
            <div className="rl-range-dial">
              {timeRanges.map((key, index) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={range === key}
                  style={{
                    left: 50 + 36 * Math.sin((index * Math.PI * 2) / timeRanges.length) + "%",
                    top: 50 - 36 * Math.cos((index * Math.PI * 2) / timeRanges.length) + "%",
                  }}
                  onClick={() => {
                    onRange(key);
                    setOpen(false);
                  }}
                >
                  {labels[key]}
                </button>
              ))}
              <FunnelIcon size={16} aria-hidden />
            </div>
          </PopoverPopup>
        </Popover>
      </div>
      {active && (
        <div className="rl-view-tools rl-view-summary">
          {filtering && (
            <button type="button" onClick={() => setOpen(true)}>
              {labels[range]}
            </button>
          )}
          {hidden.length > 0 && (
            <Popover open={showHidden} onOpenChange={setShowHidden}>
              <PopoverTrigger>
                {gt("Hidden")} · {hidden.length}
              </PopoverTrigger>
              <PopoverPopup align="start" width="sm" padding="compact">
                <div className="rl-hidden-list">
                  {hidden.map(({ key, title }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        if (hidden.length === 1) setShowHidden(false);
                        onRestore(key);
                      }}
                    >
                      <span>{title}</span>
                      {gt("Restore")}
                    </button>
                  ))}
                </div>
              </PopoverPopup>
            </Popover>
          )}
          <button
            type="button"
            onClick={() => {
              setShowHidden(false);
              setOpen(false);
              onClear();
            }}
          >
            {gt("Restore all")}
          </button>
        </div>
      )}
    </>
  );
}
