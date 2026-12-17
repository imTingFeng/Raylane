import {
  dockPanelDefaultTitle,
  type DockPanelDescriptor,
  type WorkspaceDockLayoutState,
} from "@cobyte/client-runtime/state/workspace-layout";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { DockMainPaneWidthContext } from "~/components/workspace/activeChatActionsBridge";
import {
  DockviewAdapter,
  type DockviewAdapterApi,
  type DockviewPanelRenderContext,
} from "~/components/workspace/DockviewAdapter";
import { ReadingMode, workspaceToolsKey } from "~/components/workspace/readingMode";
import { useDockPanelClose } from "~/components/workspace/useDockPanelClose";
import { V2EqualCitizenPaneHost } from "~/components/workspace/V2DockPanelHosts";
import { useWorkspaceLayoutStore } from "~/components/workspace/workspaceLayoutStore";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { observeResize } from "~/lib/observeResize";
import type { ThreadRouteTarget } from "~/threadRoutes";
import { RaylaneSidebar } from "./RaylaneSidebar";
import { RaylaneStatusBar } from "./RaylaneStatusBar";

const DIRECTORY_PANEL_ID = "session-directory";
// Panes the Raylane workspace no longer hosts; the split button opens files instead.
const LEGACY_SPLIT_KINDS: ReadonlySet<string> = new Set([
  "plugin-dock",
  "workspace-scratchpad",
  "quick-commands",
  "workspace-inspector",
]);

function hasDirectoryPanel(layout: WorkspaceDockLayoutState) {
  return Object.hasOwn(layout.panels, DIRECTORY_PANEL_ID);
}

function MeasuredPane({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  // oxlint-disable-next-line cobyte/no-unreasoned-state-sync -- narrow splits present right panels as sheets, so the chat needs its measured pane width
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      if (next > 0) setWidth((prev) => (prev === next ? prev : next));
    };
    update();
    return observeResize(element, update);
  }, []);
  return (
    <div ref={ref} className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <DockMainPaneWidthContext value={width}>{children}</DockMainPaneWidthContext>
    </div>
  );
}

/**
 * Raylane workspace: a glass session sidebar beside paper panes. Sessions dragged from the
 * sidebar split or tab the panes through the shared dock layout model.
 */
export function RaylaneShell({
  target,
  background = false,
  renderMain,
}: {
  readonly target: ThreadRouteTarget;
  readonly background?: boolean;
  readonly renderMain: (context: { readonly isActive: boolean }) => ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const store = useWorkspaceLayoutStore();
  const { layout } = store;
  const { closeSideChatPanel } = useDockPanelClose(target);
  const [showTools, setShowTools] = useLocalStorage(workspaceToolsKey, false, Schema.Boolean);
  const directoryDocked = hasDirectoryPanel(layout);

  // oxlint-disable-next-line cobyte/no-unreasoned-state-sync -- the sidebar replaces the legacy directory pane, so undock it from the persisted layout once
  useEffect(() => {
    if (directoryDocked) useWorkspaceLayoutStore.getState().setDirectoryMode("arc-drawer");
  }, [directoryDocked]);

  const findPanel = (panelId: string) =>
    layout.panels[panelId] ??
    layout.floats.flatMap((group) => group.tabs).find((tab) => tab.id === panelId);

  const isSideChat = (panel: DockPanelDescriptor | undefined) =>
    panel?.kind === "session" && Boolean(panel.isSideChat || panel.parentThreadId);

  const api: DockviewAdapterApi = {
    openPanel: (kind, openTarget) => store.openPanel({ kind }, openTarget),
    closePanel: (panelId) => {
      const panel = findPanel(panelId);
      if (panel && isSideChat(panel)) closeSideChatPanel(panelId, panel);
      else store.closePanel(panelId);
    },
    activatePanel: store.activatePanel,
    focusGroup: store.focusGroup,
    splitGroup: (groupId, direction, kind) =>
      store.splitGroup(groupId, direction, { kind: LEGACY_SPLIT_KINDS.has(kind) ? "files" : kind }),
    movePanel: store.movePanel,
    resizeSplit: store.resizeSplit,
    tearOffPanelToFloat: store.tearOffPanelToFloat,
    dockFloatingGroupToTree: store.dockFloatingGroupToTree,
    dockPanelToRootPerimeter: store.dockPanelToRootPerimeter,
    insertOrMovePanelAtZone: store.insertOrMovePanelAtZone,
    moveFloatingGroup: store.moveFloatingGroup,
    resizeFloatingGroup: store.resizeFloatingGroup,
    focusFloatingGroup: store.focusFloatingGroup,
    activateFloatingPanel: store.activateFloatingPanel,
    closeFloatingPanel: (floatId, panelId) => {
      const panel = findPanel(panelId);
      if (panel && isSideChat(panel)) closeSideChatPanel(panelId, panel);
      else store.closeFloatingPanel(floatId, panelId);
    },
    toggleMaximizeGroup: store.toggleMaximizeGroup,
    applyPreset: (preset) => store.applyPreset(preset),
    resetLayout: () => {
      store.resetLayout();
      toastManager.add({ type: "success", title: gt("Workspace layout reset to default") });
    },
  };

  const renderPanel = ({ panel, isActive }: DockviewPanelRenderContext): ReactNode => {
    const floatGroup = layout.floats.find((group) => group.tabs.some((t) => t.id === panel.id));
    const toggleFloat = () => {
      if (floatGroup) store.dockFloatingGroupToTree(floatGroup.id, layout.activeGroupId, "right");
      else store.tearOffPanelToFloat(panel.id);
    };
    switch (panel.kind) {
      case "workspace-main":
        return <MeasuredPane>{renderMain({ isActive })}</MeasuredPane>;
      case "session":
      case "terminal":
      case "diff":
      case "preview":
      case "files":
      case "settings": {
        const host = (
          <V2EqualCitizenPaneHost
            panel={panel}
            target={target}
            isActive={isActive && !background}
            isFloating={floatGroup !== undefined}
            onOpenPanel={(kind) => store.openPanel({ kind }, { position: "right" })}
            onClosePanel={api.closePanel}
            onToggleFloat={toggleFloat}
          />
        );
        return panel.kind === "session" ? <MeasuredPane>{host}</MeasuredPane> : host;
      }
      default:
        return null;
    }
  };

  const reading = !showTools && layout.maximizedGroupId === null;

  return (
    <div
      className="rl-shell"
      data-reading-mode={reading || undefined}
      data-split={Object.keys(layout.panels).length > 1 || undefined}
      inert={background}
    >
      <div className="rl-body">
        <RaylaneSidebar />
        <main className="rl-stage">
          <ReadingMode value={{ showTools, setShowTools }}>
            <DockviewAdapter
              layout={layout}
              api={api}
              renderPanel={renderPanel}
              resolvePanelTitle={(panel) =>
                panel.title ?? dockPanelDefaultTitle(panel.kind, messages)
              }
              reserveTrafficLightInset={false}
              className="rl-arena"
            />
          </ReadingMode>
        </main>
      </div>
      <RaylaneStatusBar />
    </div>
  );
}
