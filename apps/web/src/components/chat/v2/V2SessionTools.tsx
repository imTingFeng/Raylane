import { useGT } from "gt-react";
import { PanelRightIcon } from "lucide-react";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { PanelLayoutControls, type PanelLayoutControlsProps } from "../PanelLayoutControls";

interface V2SessionToolsProps {
  readonly controls: PanelLayoutControlsProps;
  readonly compact: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenFiles: () => void;
  readonly onOpenLinkedItems: (() => void) | undefined;
  readonly onOpenDiff: (() => void) | undefined;
  readonly onOpenPreview: (() => void) | undefined;
}

export function V2SessionTools({
  controls,
  compact,
  open,
  onOpenChange,
  onOpenFiles,
  onOpenLinkedItems,
  onOpenDiff,
  onOpenPreview,
}: V2SessionToolsProps) {
  const gt = useGT();
  const label = gt("Toggle right panel");
  return (
    <div
      data-session-tools=""
      className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
    >
      <PanelLayoutControls
        {...controls}
        showRightPanelControl={false}
        showTerminalControl={!compact}
        showThreadPanelControl={!compact}
      />
      <Menu
        open={open}
        onOpenChange={(next) => {
          if (next && controls.rightPanelOpen) controls.onToggleRightPanel();
          else onOpenChange(next);
        }}
      >
        <MenuTrigger
          render={<button type="button" className="v2-header-ghost" />}
          data-right-panel-toggle
          aria-label={label}
          aria-pressed={controls.rightPanelOpen}
          title={
            controls.rightPanelShortcutLabel
              ? gt("Toggle right panel ({shortcut})", {
                  shortcut: controls.rightPanelShortcutLabel,
                })
              : label
          }
          disabled={!controls.rightPanelAvailable}
        >
          <PanelRightIcon size={15} aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={onOpenFiles}>{gt("Files")}</MenuItem>
          {onOpenDiff ? <MenuItem onClick={onOpenDiff}>{gt("Changes")}</MenuItem> : null}
          {onOpenLinkedItems ? (
            <MenuItem onClick={onOpenLinkedItems}>{gt("Linked items")}</MenuItem>
          ) : null}
          {onOpenPreview ? <MenuItem onClick={onOpenPreview}>{gt("Preview")}</MenuItem> : null}
          {compact && controls.terminalAvailable ? (
            <MenuItem onClick={controls.onToggleTerminal}>{gt("Toggle terminal drawer")}</MenuItem>
          ) : null}
          {compact ? (
            <MenuItem onClick={controls.onToggleThreadPanel}>
              {gt("Toggle thread details")}
            </MenuItem>
          ) : null}
        </MenuPopup>
      </Menu>
    </div>
  );
}
