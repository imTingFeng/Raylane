import {
  activateDockPanel,
  activateFloatingPanel,
  closeDockPanel,
  closeFloatingPanel,
  closeOrRestoreLastDockPanel,
  createDefaultWorkspaceLayout,
  createDockPanelDescriptor,
  createSessionDockPanel,
  findGroupContainingPanel,
  WORKSPACE_MAIN_PANEL_ID,
  createSessionPanelId,
  createPresetWorkspaceLayout,
  decodePersistedWorkspaceLayout,
  dockFloatingGroupToTree,
  dockPanelToRootPerimeter,
  focusDockGroup,
  focusFloatingGroup,
  insertOrMoveDockPanelAtZone,
  LEGACY_WORKSPACE_DOCK_LAYOUT_STORAGE_KEY,
  moveDockPanel,
  moveFloatingGroup,
  openOrFocusDockPanel,
  resetWorkspaceLayout,
  resizeDockSplit,
  resizeFloatingGroup,
  setDirectoryMode,
  setQuickCommandsBarVisible,
  setShowSinglePaneHeader,
  splitDockGroup,
  tearOffPanelToFloat,
  toggleDirectoryMode,
  toggleMaximizeDockGroup,
  WORKSPACE_DOCK_LAYOUT_STORAGE_KEY,
  WORKSPACE_DOCK_LAYOUT_VERSION,
  type DockArenaBounds,
  type DockDirectoryMode,
  type DockDropPosition,
  type DockPanelDescriptor,
  type DockPanelKind,
  type DockPerimeterSide,
  type DockRect,
  type DockSpatialDropTarget,
  type DockSplitDirection,
  type WorkspaceDockLayoutState,
  type WorkspaceLayoutPresetId,
} from "@raylane/client-runtime/state/workspace-layout";
import type { ScopedThreadRef, ThreadId } from "@raylane/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage, type StateStorage } from "~/lib/storage";
import { restoreReadingLayout, workspaceToolsKey } from "./readingMode";

export type OpenDockPanelInput =
  | DockPanelDescriptor
  | {
      readonly id?: string | undefined;
      readonly kind: DockPanelKind;
      readonly pluginId?: string | undefined;
      readonly targetId?: string | undefined;
      readonly diffItemId?: string | undefined;
      readonly diffRevision?: string | undefined;
      readonly title?: string | undefined;
      readonly environmentId?: string | undefined;
      readonly threadId?: string | undefined;
      readonly parentThreadId?: string | undefined;
      readonly isSideChat?: boolean | undefined;
      readonly draftId?: string | undefined;
      readonly closable?: boolean | undefined;
    };

interface WorkspaceLayoutStoreState {
  layout: WorkspaceDockLayoutState;
  openPanel: (
    panel: OpenDockPanelInput,
    target?: {
      readonly groupId?: string | undefined;
      readonly position?: DockDropPosition | undefined;
    },
  ) => void;
  closePanel: (panelId: string) => void;
  closeOrRestoreLastPanel: (
    panelId: string,
    createFallbackDraftPanel?: (() => DockPanelDescriptor) | undefined,
  ) => void;
  activatePanel: (groupId: string, panelId: string) => void;
  focusGroup: (groupId: string) => void;
  splitGroup: (groupId: string, direction: DockSplitDirection, panel: OpenDockPanelInput) => void;
  movePanel: (
    sourcePanelId: string,
    targetGroupId: string,
    position: DockDropPosition,
    targetTabIndex?: number,
  ) => void;
  resizeSplit: (
    splitId: string,
    sizes: readonly number[],
    containerSpanPx?: number | undefined,
    minSpanPx?: number | undefined,
  ) => void;
  tearOffPanelToFloat: (
    panelId: string,
    rect?: Partial<DockRect> | undefined,
    arena?: DockArenaBounds | undefined,
  ) => void;
  dockFloatingGroupToTree: (
    floatId: string,
    targetGroupId: string,
    position: DockDropPosition,
    targetTabIndex?: number,
  ) => void;
  dockPanelToRootPerimeter: (
    panelId: string,
    side: DockPerimeterSide,
    ratioPct?: number | undefined,
    descriptor?: DockPanelDescriptor | undefined,
  ) => void;
  insertOrMovePanelAtZone: (panel: OpenDockPanelInput, target: DockSpatialDropTarget) => void;
  moveFloatingGroup: (
    floatId: string,
    x: number,
    y: number,
    arena?: DockArenaBounds | undefined,
  ) => void;
  resizeFloatingGroup: (
    floatId: string,
    rect: Partial<DockRect>,
    arena?: DockArenaBounds | undefined,
  ) => void;
  focusFloatingGroup: (floatId: string) => void;
  activateFloatingPanel: (floatId: string, panelId: string) => void;
  closeFloatingPanel: (floatId: string, panelId: string) => void;
  setDirectoryMode: (mode: DockDirectoryMode) => void;
  toggleDirectoryMode: () => void;
  toggleMaximizeGroup: (groupId: string) => void;
  applyPreset: (
    preset: WorkspaceLayoutPresetId,
    options?: {
      readonly directoryMode?: DockDirectoryMode | undefined;
      readonly sessions?: readonly DockPanelDescriptor[] | undefined;
    },
  ) => void;
  setQuickCommandsBarVisible: (visible: boolean) => void;
  setShowSinglePaneHeader: (show: boolean) => void;
  resetLayout: () => void;
}

function resolveBrowserStorage(): StateStorage {
  return resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined);
}

/**
 * Migrates V1 persisted dock layouts (`raylane:workspace-dock-layout:v1`) into V2
 * on first read when the V2 key is absent, without deleting or mutating V1 storage.
 */
function resolveWorkspaceLayoutStorage(): StateStorage {
  const base = resolveBrowserStorage();
  return {
    getItem: (name) => {
      const current = base.getItem(name);
      if (current !== null || name !== WORKSPACE_DOCK_LAYOUT_STORAGE_KEY) {
        return current;
      }
      const legacy = base.getItem(LEGACY_WORKSPACE_DOCK_LAYOUT_STORAGE_KEY);
      if (typeof legacy !== "string" || legacy.length === 0) {
        return null;
      }
      try {
        const parsed = JSON.parse(legacy) as {
          readonly state?: { readonly layout?: unknown } | undefined;
          readonly layout?: unknown;
        };
        const rawLayout = parsed?.state?.layout ?? parsed?.layout ?? parsed;
        const migrated = decodePersistedWorkspaceLayout(rawLayout);
        const serialized = JSON.stringify({
          state: { layout: migrated },
          version: WORKSPACE_DOCK_LAYOUT_VERSION,
        });
        base.setItem(WORKSPACE_DOCK_LAYOUT_STORAGE_KEY, serialized);
        return serialized;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => base.setItem(name, value),
    removeItem: (name) => base.removeItem(name),
  };
}

export const useWorkspaceLayoutStore = create<WorkspaceLayoutStoreState>()(
  persist(
    (set) => ({
      layout: createDefaultWorkspaceLayout(),
      openPanel: (panel, target) =>
        set((state) => {
          const descriptor = createDockPanelDescriptor(panel);
          const next = openOrFocusDockPanel(state.layout, descriptor, target);
          return next === state.layout ? state : { layout: next };
        }),
      closePanel: (panelId) =>
        set((state) => {
          const next = closeDockPanel(state.layout, panelId);
          return next === state.layout ? state : { layout: next };
        }),
      closeOrRestoreLastPanel: (panelId, createFallbackDraftPanel) =>
        set((state) => {
          const next = closeOrRestoreLastDockPanel(state.layout, panelId, createFallbackDraftPanel);
          return next === state.layout ? state : { layout: next };
        }),
      activatePanel: (groupId, panelId) =>
        set((state) => {
          const next = activateDockPanel(state.layout, groupId, panelId);
          return next === state.layout ? state : { layout: next };
        }),
      focusGroup: (groupId) =>
        set((state) => {
          const next = focusDockGroup(state.layout, groupId);
          return next === state.layout ? state : { layout: next };
        }),
      splitGroup: (groupId, direction, panel) =>
        set((state) => {
          const descriptor = createDockPanelDescriptor(panel);
          const next = splitDockGroup(state.layout, groupId, direction, descriptor);
          return next === state.layout ? state : { layout: next };
        }),
      movePanel: (sourcePanelId, targetGroupId, position, targetTabIndex) =>
        set((state) => {
          const next = moveDockPanel(
            state.layout,
            sourcePanelId,
            targetGroupId,
            position,
            targetTabIndex,
          );
          return next === state.layout ? state : { layout: next };
        }),
      resizeSplit: (splitId, sizes, containerSpanPx, minSpanPx) =>
        set((state) => {
          const next = resizeDockSplit(state.layout, splitId, sizes, containerSpanPx, minSpanPx);
          return next === state.layout ? state : { layout: next };
        }),
      tearOffPanelToFloat: (panelId, rect, arena) =>
        set((state) => {
          const next = tearOffPanelToFloat(state.layout, panelId, rect, arena);
          return next === state.layout ? state : { layout: next };
        }),
      dockFloatingGroupToTree: (floatId, targetGroupId, position, targetTabIndex) =>
        set((state) => {
          const next = dockFloatingGroupToTree(
            state.layout,
            floatId,
            targetGroupId,
            position,
            targetTabIndex,
          );
          return next === state.layout ? state : { layout: next };
        }),
      dockPanelToRootPerimeter: (panelId, side, ratioPct, descriptor) =>
        set((state) => {
          const next = dockPanelToRootPerimeter(state.layout, panelId, side, ratioPct, descriptor);
          return next === state.layout ? state : { layout: next };
        }),
      insertOrMovePanelAtZone: (panel, target) =>
        set((state) => {
          const descriptor = createDockPanelDescriptor(panel);
          const next = insertOrMoveDockPanelAtZone(state.layout, descriptor, target);
          return next === state.layout ? state : { layout: next };
        }),
      moveFloatingGroup: (floatId, x, y, arena) =>
        set((state) => {
          const next = moveFloatingGroup(state.layout, floatId, x, y, arena);
          return next === state.layout ? state : { layout: next };
        }),
      resizeFloatingGroup: (floatId, rect, arena) =>
        set((state) => {
          const next = resizeFloatingGroup(state.layout, floatId, rect, arena);
          return next === state.layout ? state : { layout: next };
        }),
      focusFloatingGroup: (floatId) =>
        set((state) => {
          const next = focusFloatingGroup(state.layout, floatId);
          return next === state.layout ? state : { layout: next };
        }),
      activateFloatingPanel: (floatId, panelId) =>
        set((state) => {
          const next = activateFloatingPanel(state.layout, floatId, panelId);
          return next === state.layout ? state : { layout: next };
        }),
      closeFloatingPanel: (floatId, panelId) =>
        set((state) => {
          const next = closeFloatingPanel(state.layout, floatId, panelId);
          return next === state.layout ? state : { layout: next };
        }),
      setDirectoryMode: (mode) =>
        set((state) => {
          const next = setDirectoryMode(state.layout, mode);
          return next === state.layout ? state : { layout: next };
        }),
      toggleDirectoryMode: () =>
        set((state) => {
          const next = toggleDirectoryMode(state.layout);
          return next === state.layout ? state : { layout: next };
        }),
      toggleMaximizeGroup: (groupId) =>
        set((state) => {
          const next = toggleMaximizeDockGroup(state.layout, groupId);
          return next === state.layout ? state : { layout: next };
        }),
      applyPreset: (preset, options) =>
        set((state) => ({
          layout: createPresetWorkspaceLayout(preset, {
            quickCommandsBarVisible: state.layout.quickCommandsBarVisible,
            showSinglePaneHeader: state.layout.showSinglePaneHeader,
            directoryMode: options?.directoryMode,
            sessions: options?.sessions,
          }),
        })),
      setQuickCommandsBarVisible: (visible) =>
        set((state) => {
          const next = setQuickCommandsBarVisible(state.layout, visible);
          return next === state.layout ? state : { layout: next };
        }),
      setShowSinglePaneHeader: (show) =>
        set((state) => {
          const next = setShowSinglePaneHeader(state.layout, show);
          return next === state.layout ? state : { layout: next };
        }),
      resetLayout: () =>
        set((state) => ({
          layout: resetWorkspaceLayout(state.layout),
        })),
    }),
    {
      name: WORKSPACE_DOCK_LAYOUT_STORAGE_KEY,
      version: WORKSPACE_DOCK_LAYOUT_VERSION,
      storage: createJSONStorage(resolveWorkspaceLayoutStorage),
      partialize: (state) => ({ layout: state.layout }),
      merge: (persisted, current) => {
        const layout = decodePersistedWorkspaceLayout(
          (persisted as { readonly layout?: unknown } | undefined)?.layout,
        );
        const reading =
          import.meta.env.MODE === "client" &&
          typeof window !== "undefined" &&
          window.matchMedia("(min-width: 768px)").matches &&
          resolveBrowserStorage().getItem(workspaceToolsKey) !== "true";
        return { ...current, layout: reading ? restoreReadingLayout(layout) : layout };
      },
    },
  ),
);

const WORKSPACE_SCRATCHPAD_STORAGE_KEY = "raylane:workspace-scratchpad:v1";

interface WorkspaceScratchpadStoreState {
  content: string;
  setContent: (content: string) => void;
  clear: () => void;
}

export const useWorkspaceScratchpadStore = create<WorkspaceScratchpadStoreState>()(
  persist(
    (set) => ({
      content: "",
      setContent: (content) => set({ content }),
      clear: () => set({ content: "" }),
    }),
    {
      name: WORKSPACE_SCRATCHPAD_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(resolveBrowserStorage),
      partialize: (state) => ({ content: state.content }),
      merge: (persisted, current) => {
        const rawContent = (persisted as { readonly content?: unknown } | undefined)?.content;
        return {
          ...current,
          content: typeof rawContent === "string" ? rawContent : current.content,
        };
      },
    },
  ),
);

type ThreadTool = "terminal" | "diff" | "files" | "preview";

/** A parked tab, a tab behind another tab, or another thread's shell is not open here. */
export function visibleThreadPanel(
  layout: WorkspaceDockLayoutState,
  ref: ScopedThreadRef | null,
  kind: ThreadTool,
): DockPanelDescriptor | null {
  if (!ref) return null;
  const id = kind === "diff" ? createDockPanelDescriptor({ kind, ...ref }).id : kind;
  const active = (id: string) => {
    const floating = layout.floats.find((group) => group.activeTabId === id);
    if (floating) return floating.tabs.find((tab) => tab.id === id);
    const panel = layout.panels[id];
    if (!panel) return undefined;
    const group = findGroupContainingPanel(layout.root, id);
    return group?.activePanelId === id &&
      (!layout.maximizedGroupId || group.id === layout.maximizedGroupId)
      ? panel
      : undefined;
  };
  // Presets provide an unbound diff which follows the main route.
  const panel = active(id) ?? (kind === "diff" ? active(kind) : undefined);
  return panel?.kind === kind &&
    (!panel.environmentId || panel.environmentId === ref.environmentId) &&
    (!panel.threadId || panel.threadId === ref.threadId)
    ? panel
    : null;
}

/** Commands operate on the focused tool first and leave the other visible splits alone. */
export function activeThreadTool(layout: WorkspaceDockLayoutState, ref: ScopedThreadRef | null) {
  let first: "files" | "diff" | "preview" | null = null;
  for (const kind of ["files", "diff", "preview"] as const) {
    const panel = visibleThreadPanel(layout, ref, kind);
    if (!panel) continue;
    if (findGroupContainingPanel(layout.root, panel.id)?.id === layout.activeGroupId) return kind;
    first ??= kind;
  }
  return first;
}

export function activeThreadToolGroup(
  layout: WorkspaceDockLayoutState,
  ref: ScopedThreadRef | null,
) {
  const kind = activeThreadTool(layout, ref);
  const panel = kind ? visibleThreadPanel(layout, ref, kind) : null;
  return panel ? (findGroupContainingPanel(layout.root, panel.id)?.id ?? null) : null;
}

export function readThreadDockContext(threadRef: ScopedThreadRef | null) {
  const { layout } = useWorkspaceLayoutStore.getState();
  return {
    terminalOpen: visibleThreadPanel(layout, threadRef, "terminal") !== null,
    previewOpen: visibleThreadPanel(layout, threadRef, "preview") !== null,
  };
}

/** Reveal the existing dock or float. Only a newly created terminal goes below the chat. */
export function openThreadDockPanel(ref: ScopedThreadRef, kind: ThreadTool) {
  const { layout, openPanel } = useWorkspaceLayoutStore.getState();
  const exists =
    layout.panels[kind] || layout.floats.some((group) => group.tabs.some((tab) => tab.id === kind));
  openPanel(
    {
      kind,
      environmentId: ref.environmentId,
      threadId: ref.threadId,
    },
    kind === "terminal" && !exists ? { position: "bottom" } : undefined,
  );
}

/** Open siblings as tabs in one split without moving an existing or floating tab. */
export function openSideThreadPanel(host: ScopedThreadRef, threadId: ThreadId) {
  const { layout, openPanel } = useWorkspaceLayoutStore.getState();
  const { environmentId } = host;
  const id = createSessionPanelId(environmentId, threadId);
  const prior =
    layout.panels[id] ?? layout.floats.flatMap((group) => group.tabs).find((tab) => tab.id === id);
  const panel = createSessionDockPanel({
    ...prior,
    environmentId,
    threadId,
    parentThreadId: host.threadId,
  });
  if (prior) {
    openPanel(panel);
    return;
  }
  const sibling = Object.values(layout.panels).find(
    (other) =>
      other.kind === "session" &&
      other.environmentId === environmentId &&
      other.parentThreadId === host.threadId,
  );
  const parentId = createSessionPanelId(environmentId, host.threadId);
  const group =
    findGroupContainingPanel(layout.root, sibling?.id ?? parentId) ??
    findGroupContainingPanel(layout.root, WORKSPACE_MAIN_PANEL_ID);
  const narrow = typeof window !== "undefined" && window.innerWidth < 800;
  openPanel(panel, { groupId: group?.id, position: sibling || narrow ? "center" : "right" });
}
