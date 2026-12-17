import { scopedThreadKey } from "@cobyte/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@cobyte/client-runtime/state/subagent-display";
import { commandDisplayText } from "@cobyte/client-runtime/work-log/command-label";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type ThreadId,
} from "@cobyte/contracts";
import * as DateTime from "effect/DateTime";
import { useGT } from "gt-react";
import { Columns2Icon, TerminalIcon } from "lucide-react";
import { useState } from "react";

import { useQuietThreadProjection, useQuietThreadShells } from "~/state/entities";
import { resolveModelBrand } from "./modelAccent";
import { jumpToRaylaneNode, type RaylaneGitBrand } from "./RaylaneGitBranch";
import { focusRaylaneLiveAgent } from "./RaylaneLiveCollabTray";
import { RaylaneModelIcon } from "./RaylaneModelIcon";

interface BranchNavItem {
  readonly id: string;
  readonly kind: "l1" | "l2" | "process";
  readonly brand: RaylaneGitBrand;
  readonly title: string;
  readonly active: boolean;
  readonly failed: boolean;
  readonly statusLabel: string;
  readonly jumpNodeId: string;
  readonly fallbackNodeId?: string;
  readonly branchId?: string;
  readonly childThreadId?: ThreadId | null;
  readonly subagentId?: string;
}

const NOTABLE_COMMAND_MS = 3_000;

function statusWord(
  status: OrchestrationV2Subagent["status"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (status) {
    case "pending":
      return gt("Queued");
    case "running":
      return gt("Running");
    case "waiting":
      return gt("Waiting");
    case "completed":
      return gt("Completed");
    case "failed":
      return gt("Failed");
    case "cancelled":
    case "interrupted":
      return gt("Stopped");
    case "idle":
      return gt("Idle");
  }
}

/**
 * Permanent minimal left-edge tick rail (keeps finished and active branches navigable even
 * after the bottom live tray retires). Hovering or clicking opens a floating branch jump list.
 */
export function RaylaneBranchMinimap({
  threadRef,
  onOpenThread,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const allShells = useQuietThreadShells();
  const [open, setOpen] = useState(false);

  if (!threadRef || !projection) return null;

  const threadKey = scopedThreadKey(threadRef);
  const items: BranchNavItem[] = [];

  for (const agent of projection.subagents) {
    const model =
      agent.executedModel ??
      agent.model ??
      agent.dispatchedTarget?.model ??
      agent.modelSelection?.model;
    const brand = resolveModelBrand({
      model,
      driver: agent.driver,
      providerInstanceId: agent.providerInstanceId,
    });
    const active = isOrchestrationV2WorkActive(agent.status);
    items.push({
      id: `sub:${agent.id}`,
      kind: "l1",
      brand,
      title: formatSubagentDisplayTitle(agent.title ?? gt("Subagent")),
      active,
      failed: agent.status === "failed",
      statusLabel: statusWord(agent.status, gt),
      jumpNodeId: active ? `subagent-fork:${agent.id}` : `subagent-merge:${agent.id}`,
      fallbackNodeId: `subagent-fork:${agent.id}`,
      branchId: agent.id,
      childThreadId: agent.childThreadId,
      subagentId: agent.id,
    });

    if (agent.childThreadId !== null) {
      const l2Shells = allShells.filter(
        (shell) =>
          shell.environmentId === threadRef.environmentId &&
          shell.archivedAt === null &&
          shell.deletedAt === null &&
          shell.lineage.parentThreadId === agent.childThreadId,
      );
      for (const shell of l2Shells) {
        const l2Active =
          shell.runtime?.status === "running" ||
          shell.runtime?.status === "starting" ||
          shell.runtime?.status === "preparing" ||
          shell.runtime?.status === "queued" ||
          shell.runtime?.status === "waiting";
        items.push({
          id: `l2:${shell.id}`,
          kind: "l2",
          brand: resolveModelBrand({
            model: shell.modelSelection?.model,
            providerInstanceId: shell.providerInstanceId,
          }),
          title: shell.title,
          active: l2Active,
          failed: shell.runtime?.status === "failed",
          statusLabel: l2Active ? gt("Running") : gt("Completed"),
          jumpNodeId: active ? `subagent-fork:${agent.id}` : `subagent-merge:${agent.id}`,
          fallbackNodeId: `subagent-fork:${agent.id}`,
          branchId: agent.id,
          childThreadId: shell.id,
        });
      }
    }
  }

  // Include active or notable (>=3s) shell commands so background processes stay reachable too.
  for (const turnItem of projection.turnItems) {
    if (turnItem.type !== "command_execution") continue;
    const isRunning = turnItem.status === "running" || turnItem.status === "pending";
    const startMs = turnItem.startedAt ? DateTime.toEpochMillis(turnItem.startedAt) : null;
    const endMs = turnItem.completedAt ? DateTime.toEpochMillis(turnItem.completedAt) : null;
    const durationMs = startMs !== null && endMs !== null ? endMs - startMs : 0;
    if (!isRunning && durationMs < NOTABLE_COMMAND_MS) continue;
    const label = turnItem.title?.trim() || commandDisplayText(turnItem.input);
    items.push({
      id: `cmd:${turnItem.id}`,
      kind: "process",
      brand: "process",
      title: label,
      active: isRunning,
      failed: turnItem.status === "failed",
      statusLabel: isRunning
        ? gt("Running")
        : turnItem.status === "failed"
          ? gt("Failed")
          : gt("Completed"),
      jumpNodeId: `cmd-fork:${turnItem.id}`,
    });
  }

  if (items.length === 0) return null;

  const handleSelect = (item: BranchNavItem) => {
    setOpen(false);
    if (item.active && item.subagentId) {
      focusRaylaneLiveAgent(threadKey, item.subagentId);
    }
    jumpToRaylaneNode(item.jumpNodeId, {
      ...(item.branchId ? { branchId: item.branchId } : {}),
      ...(item.fallbackNodeId ? { fallbackNodeId: item.fallbackNodeId } : {}),
    });
  };

  return (
    <aside
      className="rl-minimap"
      data-open={open || undefined}
      aria-label={gt("Branches")}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <div
        className="rl-minimap-rail"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={gt("Branches")}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
      >
        {items.slice(-18).map((item) => (
          <span
            key={item.id}
            className="rl-minimap-tick"
            data-kind={item.kind}
            data-brand={item.brand}
            data-active={item.active || undefined}
            data-failed={item.failed || undefined}
            aria-hidden
          />
        ))}
      </div>

      {open ? (
        <div className="rl-minimap-pop">
          <div className="rl-minimap-hd">
            <span>
              {gt("Branches")} · {items.length}
            </span>
          </div>
          <div className="rl-minimap-list">
            {items.map((item) => (
              <div key={item.id} className="rl-minimap-row" data-kind={item.kind}>
                <button type="button" className="rl-minimap-btn" onClick={() => handleSelect(item)}>
                  {item.kind === "process" ? (
                    <span className="rl-minimap-proc-ico" aria-hidden>
                      <TerminalIcon size={12} />
                    </span>
                  ) : (
                    <RaylaneModelIcon brand={item.brand === "process" ? "neutral" : item.brand} />
                  )}
                  <span className="rl-minimap-title">{item.title}</span>
                  <span
                    className="rl-minimap-stat"
                    data-active={item.active || undefined}
                    data-failed={item.failed || undefined}
                  >
                    {item.statusLabel}
                  </span>
                </button>
                {item.childThreadId ? (
                  <button
                    type="button"
                    className="rl-icon-xs rl-minimap-split"
                    aria-label={gt("Open thread")}
                    onClick={() => {
                      setOpen(false);
                      onOpenThread(item.childThreadId!);
                    }}
                  >
                    <Columns2Icon size={12} aria-hidden />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
