import type { SideThreadOpenIntent } from "@raylane/client-runtime/side-thread";
import { scopedThreadKey } from "@raylane/client-runtime/environment";
import type { ThreadStructure } from "@raylane/client-runtime/state/shell";
import { formatSubagentDisplayTitle } from "@raylane/client-runtime/state/subagent-display";
import {
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type ThreadId,
  type TurnItemId,
} from "@raylane/contracts";
import { backgroundWorkHoldsCompletion } from "@raylane/shared/orchestrationV2PendingBackgroundWork";
import { formatDuration } from "@raylane/shared/orchestrationTimingCopy";
import { useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CornerDownRightIcon,
  ShieldCheckIcon,
  SquareIcon,
  TerminalIcon,
} from "lucide-react";
import { memo, type ReactNode, useState } from "react";
import { create } from "zustand";

import {
  CommandOutputPanel,
  useCommandOutputStreaming,
} from "~/components/chat/CommandOutputPanel";
import { ShellCommandBlock } from "~/components/chat/ShellCommandBlock";
import {
  Tooltip,
  TooltipPopup,
  TooltipScrollDismissArea,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { tickTextContent } from "~/lib/tickTextContent";
import { useQuietThreadProjection, useQuietThreadShells } from "~/state/entities";
import { childThreadApprovalsAtom } from "~/state/threads";
import { formatCommandIntentName, resolveCommandPresentation } from "./commandIntent";
import { RaylaneSubagentCard, type RaylaneSubagentSummary } from "./RaylaneSubagentCard";

export interface RaylaneBackgroundWorkProps {
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly turnItems: ThreadStructure["turnItems"];
  readonly stopsGeneration: boolean;
  readonly stopDisabled: boolean;
  readonly stopping: boolean;
  readonly onStop: () => Promise<void>;
}

interface TrayPreference {
  readonly collapsed?: boolean;
  readonly focusedAgentId?: string | null;
}

interface RaylaneCollabUiState {
  readonly preferences: ReadonlyMap<string, TrayPreference>;
  readonly setCollapsed: (threadKey: string, collapsed: boolean) => void;
  readonly setFocusedAgent: (threadKey: string, agentId: string | null) => void;
}

const useRaylaneCollabUiStore = create<RaylaneCollabUiState>((set) => {
  const update = (key: string, patch: TrayPreference) =>
    set((state) => {
      const preferences = new Map(state.preferences);
      preferences.delete(key);
      preferences.set(key, { ...state.preferences.get(key), ...patch });
      // Keep only recent UI choices. The actual tasks and approvals live in the projection.
      if (preferences.size > 128) preferences.delete(preferences.keys().next().value!);
      return { preferences };
    });
  return {
    preferences: new Map(),
    setCollapsed: (key, collapsed) => update(key, { collapsed }),
    setFocusedAgent: (key, focusedAgentId) => update(key, { collapsed: false, focusedAgentId }),
  };
});

export function focusRaylaneLiveAgent(threadKey: string, agentId: string): void {
  useRaylaneCollabUiStore.getState().setFocusedAgent(threadKey, agentId);
}

type LiveAgent = RaylaneSubagentSummary &
  Pick<OrchestrationV2Subagent, "parentNodeId" | "coordinatorStepKind">;

function toSummary(
  subagent: OrchestrationV2Subagent,
  environmentId: ScopedThreadRef["environmentId"],
): LiveAgent {
  return {
    id: subagent.id,
    parentNodeId: subagent.parentNodeId,
    coordinatorStepKind: subagent.coordinatorStepKind,
    environmentId,
    childThreadId: subagent.childThreadId,
    driver: subagent.driver,
    providerInstanceId: subagent.providerInstanceId,
    model:
      subagent.executedModel ??
      subagent.model ??
      subagent.dispatchedTarget?.model ??
      subagent.modelSelection?.model,
    title: subagent.title ?? "",
    status: subagent.status,
    progress: subagent.progress,
    result: subagent.result,
    startedAt: subagent.startedAt,
    completedAt: subagent.completedAt,
    origin: subagent.origin,
  };
}

function useActiveCollabState(threadRef: ScopedThreadRef | null) {
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef)).filter(
    (entry) => entry.thread.environmentId === threadRef?.environmentId,
  );
  const threadKey = threadRef ? scopedThreadKey(threadRef) : "";
  const collapsed = useRaylaneCollabUiStore((s) =>
    Boolean(s.preferences.get(threadKey)?.collapsed),
  );
  const setCollapsed = useRaylaneCollabUiStore((s) => s.setCollapsed);
  const focusedAgentId = useRaylaneCollabUiStore(
    (s) => s.preferences.get(threadKey)?.focusedAgentId,
  );
  const setFocusedAgent = useRaylaneCollabUiStore((s) => s.setFocusedAgent);

  if (!threadRef || !projection) {
    return {
      projection: null,
      threadKey,
      collapsed,
      setCollapsed,
      focusedAgentId,
      setFocusedAgent,
      approvals,
      activeAgents: [] as LiveAgent[],
    };
  }

  const approvalThreadIds = new Set(approvals.map((entry) => entry.thread.threadId));
  const activeAgents = projection.subagents
    .filter(
      (agent) =>
        isOrchestrationV2WorkActive(agent.status) ||
        (agent.childThreadId !== null && approvalThreadIds.has(agent.childThreadId)),
    )
    .map((agent) => toSummary(agent, threadRef.environmentId));

  return {
    projection,
    threadKey,
    collapsed,
    setCollapsed,
    focusedAgentId,
    setFocusedAgent,
    approvals,
    activeAgents,
  };
}

const EMPTY_THREAD_ID_SET: ReadonlySet<ThreadId> = new Set();

/** Child thread IDs whose approval buttons are already visible inside the non-collapsed tray. */
export function useRaylaneCoveredApprovalThreadIds(
  threadRef: ScopedThreadRef | null,
): ReadonlySet<ThreadId> {
  const { collapsed, approvals, activeAgents } = useActiveCollabState(threadRef);
  const allShells = useQuietThreadShells();
  if (collapsed || activeAgents.length === 0 || approvals.length === 0 || !threadRef) {
    return EMPTY_THREAD_ID_SET;
  }
  const visibleIds = new Set<ThreadId>();
  for (const agent of activeAgents) {
    if (agent.childThreadId === null) continue;
    visibleIds.add(agent.childThreadId);
    for (const shell of allShells) {
      if (
        shell.environmentId === threadRef.environmentId &&
        shell.archivedAt === null &&
        shell.deletedAt === null &&
        shell.lineage.parentThreadId === agent.childThreadId
      ) {
        visibleIds.add(shell.id);
      }
    }
  }
  const covered = new Set<ThreadId>();
  for (const entry of approvals) {
    if (visibleIds.has(entry.thread.threadId)) {
      covered.add(entry.thread.threadId);
    }
  }
  return covered;
}

interface LiveProcessItem {
  readonly key: string;
  readonly intent: string | null;
  readonly label: string;
  readonly commandText: string | undefined;
  readonly waiting: boolean;
  readonly startedAtMs: number | null;
  readonly outputItemId: TurnItemId | undefined;
  readonly outputThreadId: ThreadId;
  readonly isRunning: boolean;
}

const BackgroundProcessRow = memo(function BackgroundProcessRow({
  environmentId,
  processItem,
  initiallyExpanded,
}: {
  readonly environmentId: EnvironmentId;
  readonly processItem: LiveProcessItem;
  readonly initiallyExpanded: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const streamsOutput = useCommandOutputStreaming(environmentId);

  return (
    <div className="rl-proc" data-open={expanded || undefined}>
      <div className="rl-proc-progress" aria-hidden />
      <div
        className="rl-proc-hd"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setExpanded((prev) => !prev);
          }
        }}
      >
        <span className="rl-proc-ico" aria-hidden>
          <TerminalIcon size={13} />
        </span>
        <span className="rl-proc-state">
          <span className="rl-dot" data-kind="proc" aria-hidden />
          <span>{processItem.waiting ? gt("Waiting") : gt("Running")}</span>
        </span>
        {processItem.intent ? <span className="rl-proc-intent">{processItem.intent}</span> : null}
        <span className="rl-proc-cmd">{processItem.label}</span>
        <div className="rl-a-right">
          {processItem.startedAtMs !== null ? (
            <span
              className="rl-time rl-proc-time"
              ref={tickTextContent(
                (nowMs) =>
                  formatDuration(Math.max(1_000, nowMs - processItem.startedAtMs!), messages),
                true,
              )}
            />
          ) : null}

          <span className="rl-chev" aria-hidden>
            {expanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
          </span>
        </div>
      </div>

      {expanded ? (
        <div className="rl-proc-body">
          {processItem.commandText ? (
            <div className="rl-proc-shell">
              <ShellCommandBlock command={processItem.commandText} />
            </div>
          ) : null}
          {processItem.outputItemId && streamsOutput && processItem.isRunning ? (
            <div className="rl-proc-output">
              <CommandOutputPanel
                environmentId={environmentId}
                threadId={processItem.outputThreadId}
                itemId={processItem.outputItemId}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

/** Preserve trackpad and touch scrolling. Consume a mouse wheel only while the strip moves. */
function bindTaskStrip(strip: HTMLDivElement | null) {
  if (!strip) return;
  const controller = new AbortController();
  const { signal } = controller;
  strip.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY))
        return;
      const before = strip.scrollLeft;
      strip.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 18 : 1);
      if (before !== strip.scrollLeft) event.preventDefault();
    },
    { signal, passive: false },
  );
  let drag: { x: number; start: number } | null = null;
  strip.addEventListener(
    "pointerdown",
    (event) => {
      drag =
        event.pointerType === "mouse" && event.button === 0 && strip.scrollWidth > strip.clientWidth
          ? { x: event.clientX, start: strip.scrollLeft }
          : null;
    },
    { signal },
  );
  strip.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || !(event.buttons & 1)) return;
      const dx = event.clientX - drag.x;
      if (!strip.hasPointerCapture(event.pointerId)) {
        if (Math.abs(dx) < 5) return;
        // Capturing on the strip keeps a drag release from activating the underlying task.
        strip.setPointerCapture(event.pointerId);
      }
      strip.scrollLeft = drag.start - dx;
    },
    { signal },
  );
  const endDrag = () => {
    drag = null;
  };
  strip.addEventListener("pointercancel", endDrag, { signal });
  strip.addEventListener("pointerup", endDrag, { signal });
  return () => controller.abort();
}

function TaskShortcut({
  label,
  detail,
  children,
  onSelect,
}: {
  readonly label: string;
  readonly detail?: string;
  readonly children: ReactNode;
  readonly onSelect: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className="inline-flex h-6 max-w-40 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-(--rl-fg2) hover:bg-(--rl-recess-hover) hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            onClick={onSelect}
          >
            {children}
            <span className="truncate">{label}</span>
          </button>
        }
      />
      <TooltipPopup>{detail ?? label}</TooltipPopup>
    </Tooltip>
  );
}

const LONG_LIVE_COMMAND_MS = 60_000;

/**
 * Scheme A persistent live tray seamlessly attached to the top of the main composer shell.
 * Hosts active L1/L2 subagents, detached background processes, and long-running (>=60s)
 * commands without cluttering short routine tool calls.
 */
export function RaylaneLiveCollabTray({
  threadRef,
  backgroundWork,
  onOpenThread,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly backgroundWork?: RaylaneBackgroundWorkProps | undefined;
  readonly onOpenThread: (threadId: ThreadId, intent?: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const {
    projection,
    threadKey,
    collapsed,
    setCollapsed,
    focusedAgentId,
    setFocusedAgent,
    approvals,
    activeAgents,
  } = useActiveCollabState(threadRef);
  const [thresholdNowMs, setThresholdNowMs] = useState(0);
  const [quickFocus, setQuickFocus] = useState<{ processKey: string | null } | null>(null);

  const activeLiveCommands = [];
  let nextDeadline: number | null = null;
  for (const item of projection?.turnItems ?? []) {
    if (
      item.type !== "command_execution" ||
      (item.status !== "running" && item.status !== "pending")
    )
      continue;
    const startedMs = item.startedAt
      ? DateTime.toEpochMillis(item.startedAt)
      : DateTime.toEpochMillis(item.updatedAt);
    const deadline = startedMs + LONG_LIVE_COMMAND_MS;
    if (deadline <= thresholdNowMs) {
      activeLiveCommands.push({ item, startedAtMs: startedMs });
    } else if (nextDeadline === null || deadline < nextDeadline) {
      nextDeadline = deadline;
    }
  }
  // A new command can arrive hours after mount or be overdue when a thread reconnects.
  if (useDeadlinePassed(nextDeadline) && nextDeadline !== null) {
    setThresholdNowMs(() => Math.max(nextDeadline, Date.now()));
  }

  if (!threadRef || !projection) return null;

  const activeChildIds = new Set(
    activeAgents.flatMap((agent) => (agent.childThreadId !== null ? [agent.childThreadId] : [])),
  );
  const processItems: LiveProcessItem[] = [];
  const seenItemIds = new Set<string>();
  const seenNativeIds = new Set<string>();

  // 1. Long-running (>=60s) live commands inside the active turn.
  for (const { item, startedAtMs } of activeLiveCommands) {
    seenItemIds.add(item.id);
    if (item.nativeItemRef?.nativeId) seenNativeIds.add(item.nativeItemRef.nativeId);
    const commandText = item.input.trim() || undefined;
    const presentation = resolveCommandPresentation({
      title: item.title,
      command: commandText,
    });
    const intent = formatCommandIntentName(presentation, messages);
    const label =
      presentation.preview || gt("Command", { $context: "title of a background shell command" });
    processItems.push({
      key: `live-cmd:${item.id}`,
      intent,
      label,
      commandText,
      waiting: item.status === "pending",
      startedAtMs,
      outputItemId: item.id,
      outputThreadId: item.threadId ?? threadRef.threadId,
      isRunning: item.status === "running",
    });
  }

  // 2. Post-run pending background tasks & live-run holding commands (deduped against live cmds & L1s).
  const turnItems = backgroundWork?.turnItems ?? projection.turnItems;
  for (const task of backgroundWork?.tasks ?? []) {
    if (task.kind === "subagent" && task.childThreadId && activeChildIds.has(task.childThreadId)) {
      continue;
    }
    const itemKey = task.nativeItemId ?? task.taskId;
    if (
      (task.itemId && seenItemIds.has(task.itemId)) ||
      seenNativeIds.has(itemKey) ||
      seenItemIds.has(itemKey)
    ) {
      continue;
    }
    const matched = turnItems.findLast((candidate) =>
      task.itemId === undefined
        ? (candidate.nativeItemRef?.nativeId || candidate.id) === itemKey
        : candidate.id === task.itemId,
    );
    const commandItem = matched?.type === "command_execution" ? matched : undefined;
    const commandText = task.command ?? commandItem?.input;
    const presentation = resolveCommandPresentation({
      title: matched?.title,
      description: task.description,
      command: commandText,
    });
    const intent = formatCommandIntentName(presentation, messages);
    const label =
      presentation.preview || gt("Command", { $context: "title of a background shell command" });
    const startedAtMs = matched?.startedAt
      ? DateTime.toEpochMillis(matched.startedAt)
      : commandItem?.updatedAt
        ? DateTime.toEpochMillis(commandItem.updatedAt)
        : null;
    processItems.push({
      key: `bg-task:${task.taskId}`,
      intent,
      label,
      commandText,
      waiting: backgroundWorkHoldsCompletion([task]),
      startedAtMs,
      outputItemId: task.itemId ?? commandItem?.id,
      outputThreadId: task.sourceThreadId ?? matched?.threadId ?? threadRef.threadId,
      isRunning: matched?.status === "running",
    });
  }

  const totalCount = activeAgents.length + processItems.length;
  if (totalCount === 0) return null;

  const defaultFocusedId =
    activeAgents.find(
      (agent) =>
        agent.childThreadId !== null &&
        approvals.some((entry) => entry.thread.threadId === agent.childThreadId),
    )?.id ??
    activeAgents[0]?.id ??
    null;
  const resolvedFocusId =
    focusedAgentId === null || activeAgents.some((agent) => agent.id === focusedAgentId)
      ? focusedAgentId
      : defaultFocusedId;

  return (
    <section
      className="rl-a-sheet @container/tray"
      data-raylane-live-collab="true"
      data-raylane-live-processes={processItems.length > 0 ? "true" : undefined}
      data-collapsed={collapsed || undefined}
      aria-label={gt("Running")}
    >
      <div className="rl-a-sheet-hd flex-wrap">
        <div className="rl-a-sheet-hd-left me-auto flex-wrap whitespace-nowrap">
          <span
            className="rl-dot"
            data-kind={processItems.length > 0 ? "proc" : "live"}
            aria-hidden
          />
          <span>
            {gt("Running")} · {totalCount}
          </span>
          {approvals.length > 0 ? (
            <>
              <span className="rl-a-hd-sep" aria-hidden />
              <span className="rl-dot" data-kind="warn" aria-hidden />
              <span className="rl-a-hd-warn">
                {gt("Approval needed")} · {approvals.length}
              </span>
            </>
          ) : null}
        </div>
        {collapsed ? (
          <TooltipScrollDismissArea
            key={threadKey}
            className="min-w-0 flex-1 @max-[32rem]/tray:order-last @max-[32rem]/tray:basis-full"
          >
            <div
              role="group"
              aria-label={gt("Running")}
              className="flex touch-pan-x items-center gap-1 overflow-x-auto overscroll-x-contain select-none [scrollbar-width:none]"
              ref={bindTaskStrip}
              onKeyDown={(event) => {
                if (!(event.target instanceof HTMLButtonElement)) return;
                const current = event.target;
                const next =
                  event.key === "ArrowLeft"
                    ? current.previousElementSibling
                    : event.key === "ArrowRight"
                      ? current.nextElementSibling
                      : event.key === "Home"
                        ? event.currentTarget.firstElementChild
                        : event.key === "End"
                          ? event.currentTarget.lastElementChild
                          : null;
                if (next instanceof HTMLButtonElement) {
                  event.preventDefault();
                  next.focus();
                }
              }}
            >
              {activeAgents.map((agent) => {
                const title = formatSubagentDisplayTitle(agent.title.trim()) || gt("Subagent");
                const review =
                  agent.coordinatorStepKind === "verify" ||
                  agent.coordinatorStepKind === "review_plan" ||
                  agent.coordinatorStepKind === "review_delivery";
                const nested = activeAgents.some((parent) => parent.id === agent.parentNodeId);
                const approval = approvals.some(
                  (entry) => entry.thread.threadId === agent.childThreadId,
                );
                return (
                  <TaskShortcut
                    key={agent.id}
                    label={title}
                    onSelect={() => {
                      setQuickFocus({ processKey: null });
                      setFocusedAgent(threadKey, agent.id);
                    }}
                  >
                    {nested ? (
                      <CornerDownRightIcon size={13} aria-hidden className="shrink-0" />
                    ) : null}
                    {review ? (
                      <ShieldCheckIcon size={13} aria-hidden className="shrink-0" />
                    ) : !nested && !approval ? (
                      <span className="rl-dot" aria-hidden />
                    ) : null}
                    {approval ? (
                      <span
                        className="rl-dot"
                        data-kind="warn"
                        role="img"
                        aria-label={gt("Approval needed")}
                      />
                    ) : null}
                  </TaskShortcut>
                );
              })}
              {processItems.map((processItem) => (
                <TaskShortcut
                  key={processItem.key}
                  label={processItem.intent || processItem.label}
                  detail={processItem.label}
                  onSelect={() => {
                    setQuickFocus({ processKey: processItem.key });
                    setFocusedAgent(threadKey, null);
                  }}
                >
                  <TerminalIcon
                    size={13}
                    aria-hidden
                    className="shrink-0 text-(--rl-proc-accent)"
                  />
                </TaskShortcut>
              ))}
            </div>
          </TooltipScrollDismissArea>
        ) : null}
        {backgroundWork && backgroundWork.tasks.length > 0 ? (
          <button
            type="button"
            className="rl-btn-stop"
            disabled={backgroundWork.stopDisabled}
            onClick={() => void backgroundWork.onStop()}
          >
            <SquareIcon size={9} aria-hidden />
            {backgroundWork.stopping ? (
              gt("Stopping")
            ) : backgroundWork.stopsGeneration ? (
              gt("Stop generation")
            ) : (
              <>
                {gt("Stop")} {"\u00b7"} <T>Background work</T>
              </>
            )}
          </button>
        ) : null}
        <button
          type="button"
          className="rl-btn-ghost"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(threadKey, !collapsed)}
        >
          {collapsed ? gt("Expand") : gt("Collapse")}
        </button>
      </div>

      {!collapsed ? (
        <div
          className="rl-a-sheet-list"
          ref={(list) => {
            if (!list || !quickFocus) return;
            const target = list.querySelector<HTMLElement>(
              quickFocus.processKey === null
                ? ".rl-a-item[data-open] > .rl-a-item-hd"
                : ".rl-proc[data-open] > .rl-proc-hd",
            );
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: "nearest" });
            setQuickFocus(null);
          }}
        >
          {processItems.map((processItem) => (
            <BackgroundProcessRow
              key={threadKey + ":" + processItem.key}
              environmentId={threadRef.environmentId}
              processItem={processItem}
              initiallyExpanded={quickFocus?.processKey === processItem.key}
            />
          ))}

          {activeAgents.map((agent) => {
            const expanded = resolvedFocusId === agent.id;
            return (
              <RaylaneSubagentCard
                key={threadKey + ":" + agent.id}
                variant="tray"
                agent={agent}
                expanded={expanded}
                onToggle={() => setFocusedAgent(threadKey, expanded ? null : agent.id)}
                onOpenThread={onOpenThread}
                approvals={approvals}
                showL2Children
              />
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
