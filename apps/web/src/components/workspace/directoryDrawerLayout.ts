import {
  clampSplitSizesToMinPx,
  listDockGroups,
  normalizeSplitSizes,
  setDirectoryMode,
  type DockLayoutNode,
  type WorkspaceDockLayoutState,
} from "@raylane/client-runtime/state/workspace-layout";
import type { DockviewAdapterApi } from "./DockviewAdapter";

type ResizeSplit = DockviewAdapterApi["resizeSplit"];

export function directoryDrawerLayout(saved: WorkspaceDockLayoutState, saveSizes: ResizeSplit) {
  const drawer = setDirectoryMode(saved, "arc-drawer");
  const groups = new Map(listDockGroups(drawer.root).map((group) => [group.id, group]));
  const resizeHandlers = new Map<string, ResizeSplit>();

  // Keep even single-child splits in the rendered tree. Reparenting the portal would reload
  // embedded HTML frames and discard their state every time the viewport crosses the breakpoint.
  const project = (node: DockLayoutNode): DockLayoutNode | null => {
    if (node.type === "group") return groups.get(node.id) ?? null;
    const branches = node.children.map(project);
    const children = branches.filter((child) => child !== null);
    if (children.length === 0) return null;
    if (children.length === branches.length) return { ...node, children };

    const visible = node.sizes.filter((_, index) => branches[index] !== null);
    const weight = visible.reduce((sum, size) => sum + size, 0);
    // Resizing two remaining panes must preserve the hidden directory's share on wide screens.
    resizeHandlers.set(node.id, (id, sizes, span, min) => {
      const next = span ? clampSplitSizesToMinPx(sizes, span, min) : sizes;
      let index = 0;
      saveSizes(
        id,
        node.sizes.map((size, i) =>
          branches[i] === null ? size : (next[index++]! * weight) / 100,
        ),
      );
    });
    return { ...node, children, sizes: normalizeSplitSizes(visible, children.length) };
  };
  const layout = { ...drawer, root: project(saved.root) ?? drawer.root };
  const resizeSplit: ResizeSplit = (id, ...args) =>
    (resizeHandlers.get(id) ?? saveSizes)(id, ...args);
  return { layout, resizeSplit };
}
