import type { ReactNode } from "react";
import { create } from "zustand";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import type { GitBranchNodeMarker, GitGraphBrand, TimelineGitRowLayout } from "./raylaneGitGraph";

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
 * Notifies subscribers so collapsed bursts or cards reveal/expand the target before scroll.
 */
function jumpToRaylaneNode(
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

const TRUNK_X = 27;
const LANE_STEP = 8;
const GUTTER_WIDTH = 34;
const USER_DOT_Y = 22;
const NODE_BASE_Y = 18;
const NODE_STEP_Y = 30;

function laneX(lane: number): number {
  return TRUNK_X - lane * LANE_STEP;
}

function brandColorVar(brand: GitGraphBrand): string {
  switch (brand) {
    case "gpt":
      return "var(--rl-gpt)";
    case "claude":
      return "var(--rl-claude)";
    case "gemini":
      return "var(--rl-gemini)";
    case "process":
      return "var(--rl-proc-accent)";
    case "neutral":
      return "var(--muted-foreground)";
  }
}

function NodeHitMarker({
  marker,
  topPx,
  onFocusLive,
}: {
  readonly marker: GitBranchNodeMarker;
  readonly topPx: number;
  readonly onFocusLive?: ((subagentId: string) => void) | undefined;
}) {
  const x = marker.kind === "fork" ? laneX(marker.lane) : TRUNK_X;
  const color = marker.failed ? "var(--rl-bad)" : brandColorVar(marker.brand);

  const handleJump = () => {
    if (marker.kind === "fork" && marker.active) {
      if (marker.subagentId && onFocusLive) {
        onFocusLive(marker.subagentId);
      }
      const tray = document.querySelector('[data-raylane-live-collab="true"]');
      tray?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    if (marker.targetNodeId) {
      jumpToRaylaneNode(marker.targetNodeId, { branchId: marker.branchId });
      return;
    }
    jumpToRaylaneNode(marker.nodeId, { branchId: marker.branchId });
  };

  return (
    <Tooltip>
      <TooltipTrigger
        delay={110}
        render={
          <button
            type="button"
            className="rl-git-hit"
            data-kind={marker.kind}
            data-brand={marker.brand}
            data-active={marker.active || undefined}
            data-failed={marker.failed || undefined}
            style={{
              left: `${x - 9}px`,
              top: `${topPx - 9}px`,
              ["--rl-branch-c" as string]: color,
            }}
            aria-label={marker.title || marker.branchId}
            onClick={(event) => {
              event.stopPropagation();
              handleJump();
            }}
          >
            <span className="rl-git-node" />
          </button>
        }
      />
      <TooltipPopup side="right" className="max-w-72">
        <div className="rl-git-tip">
          <div className="rl-git-tip-title">{marker.title}</div>
          {marker.meta ? <div className="rl-git-tip-meta">{marker.meta}</div> : null}
          {marker.detail ? <div className="rl-git-tip-detail">{marker.detail}</div> : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

/**
 * Wraps every row in MessagesTimeline with a seamless left-edge Git trunk & branch gutter.
 * Pure-CSS 1.5px rails keep vertical trunk & branch lines pixel-exact across rows of any height;
 * fixed-pixel SVG paths render crisp Bezier fork/merge curves and interactive jump markers.
 */
export function RaylaneTimelineGitRow({
  layout,
  contentClassName,
  onFocusLive,
  children,
}: {
  readonly layout: TimelineGitRowLayout | undefined;
  readonly contentClassName?: string | undefined;
  readonly onFocusLive?: ((subagentId: string) => void) | undefined;
  readonly children: ReactNode;
}) {
  if (!layout) {
    return contentClassName ? <div className={contentClassName}>{children}</div> : <>{children}</>;
  }

  const hasMarkers = layout.forks.length > 0 || layout.merges.length > 0;
  const curveHeight = Math.max(
    44,
    NODE_BASE_Y + Math.max(1, layout.forks.length) * NODE_STEP_Y + 16,
  );
  const primaryMerge = layout.merges[0];
  const combinedMergeMarker: GitBranchNodeMarker | null =
    primaryMerge === undefined
      ? null
      : layout.merges.length === 1
        ? primaryMerge
        : {
            ...primaryMerge,
            title: layout.merges.map((entry) => entry.title).join(" · "),
            failed: layout.merges.some((entry) => entry.failed),
          };

  return (
    <div className="rl-graph-row" data-raylane-node={layout.rowNodeId ?? undefined}>
      <div className="rl-graph-gutter" aria-hidden={!hasMarkers || undefined}>
        {/* Continuous main trunk segment (always present across rows) */}
        {layout.showTrunkTop || layout.showTrunkBottom ? (
          <span
            className="rl-git-trunk-seg"
            style={{
              left: `${TRUNK_X - 0.75}px`,
              top: layout.showTrunkTop ? "-1px" : `${USER_DOT_Y}px`,
              bottom: layout.showTrunkBottom ? "-1px" : undefined,
              height: layout.showTrunkBottom ? undefined : `${USER_DOT_Y + 1}px`,
            }}
          />
        ) : null}

        {/* Continuous pass-through child branch rails */}
        {layout.passLanes.map((pass) => (
          <span
            key={`pass-${pass.lane}`}
            className="rl-git-pass-seg"
            style={{
              left: `${laneX(pass.lane) - 0.75}px`,
              background: brandColorVar(pass.brand),
              opacity: pass.active ? 0.74 : 0.44,
            }}
          />
        ))}

        {/* Vertical continuation tails below newly forked branches that stay open past this row */}
        {layout.forks.map((fork, idx) => {
          if (!fork.continuesBelow) return null;
          const y = NODE_BASE_Y + idx * NODE_STEP_Y;
          const x = laneX(fork.lane);
          const color = fork.failed ? "var(--rl-bad)" : brandColorVar(fork.brand);
          return (
            <span
              key={`tail-${fork.nodeId}`}
              className="rl-git-tail"
              style={{
                left: `${x - 0.75}px`,
                top: `${y + 5}px`,
                background: color,
                opacity: fork.active ? 0.78 : 0.48,
              }}
            />
          );
        })}

        {/* Fixed-pixel Bezier curves for fork-out, self-contained loop, and merge-back */}
        {hasMarkers || layout.showUserTrunkDot ? (
          <svg
            className="rl-graph-curves"
            width={GUTTER_WIDTH}
            height={curveHeight}
            viewBox={`0 0 ${GUTTER_WIDTH} ${curveHeight}`}
            aria-hidden
          >
            {layout.showUserTrunkDot ? (
              <circle cx={TRUNK_X} cy={USER_DOT_Y} r={2.6} className="rl-git-user-dot" />
            ) : null}
            {layout.forks.map((fork, idx) => {
              const y = NODE_BASE_Y + idx * NODE_STEP_Y;
              const x = laneX(fork.lane);
              const color = fork.failed ? "var(--rl-bad)" : brandColorVar(fork.brand);
              const pathD = fork.continuesBelow
                ? `M ${TRUNK_X} ${Math.max(0, y - 12)} C ${TRUNK_X} ${y - 2}, ${x} ${y - 4}, ${x} ${y + 6}`
                : `M ${TRUNK_X} ${Math.max(0, y - 11)} C ${TRUNK_X} ${y - 3}, ${x} ${y - 4}, ${x} ${y} C ${x} ${y + 4}, ${TRUNK_X} ${y + 3}, ${TRUNK_X} ${y + 11}`;
              return (
                <path
                  key={`fork-c-${fork.nodeId}`}
                  d={pathD}
                  fill="none"
                  stroke={color}
                  strokeWidth={1.5}
                  strokeOpacity={fork.active ? 0.86 : 0.62}
                />
              );
            })}
            {layout.merges.map((merge) => {
              const y = NODE_BASE_Y;
              const x = laneX(merge.lane);
              const color = merge.failed ? "var(--rl-bad)" : brandColorVar(merge.brand);
              return (
                <path
                  key={`merge-c-${merge.nodeId}`}
                  d={`M ${x} 0 L ${x} ${Math.max(3, y - 8)} C ${x} ${y + 2}, ${TRUNK_X} ${y - 1}, ${TRUNK_X} ${y + 10}`}
                  fill="none"
                  stroke={color}
                  strokeWidth={1.5}
                  strokeOpacity={0.82}
                />
              );
            })}
          </svg>
        ) : null}

        {layout.forks.map((fork, idx) => (
          <NodeHitMarker
            key={`fork-h-${fork.nodeId}`}
            marker={fork}
            topPx={NODE_BASE_Y + idx * NODE_STEP_Y}
            onFocusLive={onFocusLive}
          />
        ))}
        {combinedMergeMarker ? (
          <NodeHitMarker
            key={`merge-h-${combinedMergeMarker.nodeId}`}
            marker={combinedMergeMarker}
            topPx={NODE_BASE_Y}
            onFocusLive={onFocusLive}
          />
        ) : null}
      </div>

      <div
        className={contentClassName ? `rl-graph-content ${contentClassName}` : "rl-graph-content"}
      >
        {children}
      </div>
    </div>
  );
}
