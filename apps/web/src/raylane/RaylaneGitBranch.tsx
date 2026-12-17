import { create } from "zustand";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import type { ModelBrand } from "./modelAccent";

export type RaylaneGitBrand = ModelBrand | "process";
export type RaylaneGitNodeKind = "fork" | "merge";

interface RaylaneJumpState {
  readonly targetNodeId: string | null;
  readonly targetBranchId: string | null;
  readonly requestSeq: number;
  readonly requestJump: (nodeId: string, branchId?: string | null) => void;
}

export const useRaylaneJumpStore = create<RaylaneJumpState>((set) => ({
  targetNodeId: null,
  targetBranchId: null,
  requestSeq: 0,
  requestJump: (nodeId, branchId = null) =>
    set((state) => ({
      targetNodeId: nodeId,
      targetBranchId: branchId,
      requestSeq: state.requestSeq + 1,
    })),
}));

function flashElement(element: Element) {
  element.setAttribute("data-raylane-flash", "true");
  window.setTimeout(() => {
    element.removeAttribute("data-raylane-flash");
  }, 1_200);
}

/**
 * Scrolls smoothly to a Raylane Git branch anchor in the active timeline and flashes it.
 * Also notifies subscribers so collapsed bursts or cards can reveal the target before scroll.
 */
export function jumpToRaylaneNode(
  nodeId: string,
  options?: { readonly branchId?: string | null; readonly fallbackNodeId?: string | null },
): boolean {
  useRaylaneJumpStore.getState().requestJump(nodeId, options?.branchId ?? null);
  const locate = () => {
    const primary = document.querySelector(`[data-raylane-node="${CSS.escape(nodeId)}"]`);
    if (primary) return primary;
    if (options?.fallbackNodeId) {
      return document.querySelector(`[data-raylane-node="${CSS.escape(options.fallbackNodeId)}"]`);
    }
    return null;
  };
  const immediate = locate();
  if (immediate) {
    immediate.scrollIntoView({ behavior: "smooth", block: "center" });
    flashElement(immediate);
    return true;
  }
  window.requestAnimationFrame(() => {
    const deferred = locate();
    if (!deferred) return;
    deferred.scrollIntoView({ behavior: "smooth", block: "center" });
    flashElement(deferred);
  });
  return false;
}

/**
 * Interactive Git-style fork (`○`) or merge (`●`) marker sitting in the left gutter of a
 * subagent or background-process timeline row. Hovering reveals brief metadata; clicking
 * jumps to the paired fork/merge anchor or focuses the live tray.
 */
export function RaylaneGitNode({
  kind,
  brand,
  active = false,
  failed = false,
  tooltipTitle,
  tooltipMeta,
  tooltipDetail,
  ariaLabel,
  onJump,
}: {
  readonly kind: RaylaneGitNodeKind;
  readonly brand: RaylaneGitBrand;
  readonly active?: boolean;
  readonly failed?: boolean;
  readonly tooltipTitle: string;
  readonly tooltipMeta?: string | null | undefined;
  readonly tooltipDetail?: string | null | undefined;
  readonly ariaLabel: string;
  readonly onJump: () => void;
}) {
  return (
    <div
      className="rl-git-col"
      data-kind={kind}
      data-brand={brand}
      data-active={active || undefined}
      data-failed={failed || undefined}
    >
      <svg className="rl-git-svg" viewBox="0 0 26 44" preserveAspectRatio="none" aria-hidden>
        <line x1="9" y1="0" x2="9" y2="44" className="rl-git-trunk" />
        {kind === "fork" ? (
          <path d="M9 4 C9 13, 20 11, 20 20 L20 44" className="rl-git-curve" />
        ) : (
          <path d="M20 0 L20 10 C20 18, 9 16, 9 25" className="rl-git-curve" />
        )}
      </svg>

      <Tooltip>
        <TooltipTrigger
          delay={120}
          render={
            <button
              type="button"
              className="rl-git-hit"
              data-kind={kind}
              aria-label={ariaLabel}
              onClick={(event) => {
                event.stopPropagation();
                onJump();
              }}
            >
              <span className="rl-git-node" />
            </button>
          }
        />
        <TooltipPopup side="right" className="max-w-72">
          <div className="rl-git-tip">
            <div className="rl-git-tip-title">{tooltipTitle}</div>
            {tooltipMeta ? <div className="rl-git-tip-meta">{tooltipMeta}</div> : null}
            {tooltipDetail ? <div className="rl-git-tip-detail">{tooltipDetail}</div> : null}
          </div>
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}
