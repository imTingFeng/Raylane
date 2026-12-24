import { createContext } from "react";
import {
  closeDockPanel,
  type WorkspaceDockLayoutState,
} from "@raylane/client-runtime/state/workspace-layout";

export const workspaceToolsKey = "raylane.workspace.tools.v1";

// Keep the file selection in the thread, but don't reopen a stale preview beside a single chat.
export function restoreReadingLayout(layout: WorkspaceDockLayoutState) {
  if (
    !layout.panels["workspace-main"] ||
    layout.panels.files?.kind !== "files" ||
    layout.maximizedGroupId ||
    layout.floats.length ||
    Object.values(layout.panels).some(
      (panel) => !["workspace-main", "session-directory", "files"].includes(panel.kind),
    )
  )
    return layout;
  return closeDockPanel(layout, "files");
}

export const ReadingMode = createContext<{
  readonly showTools: boolean;
  readonly setShowTools: (enabled: boolean) => void;
} | null>(null);
