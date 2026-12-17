import { scopedThreadKey } from "@cobyte/client-runtime/environment";
import type { ThreadStructure } from "@cobyte/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type ThreadId,
  type TurnItemId,
} from "@cobyte/contracts";
import { backgroundWorkHoldsCompletion } from "@cobyte/shared/orchestrationV2PendingBackgroundWork";
import { formatDuration } from "@cobyte/shared/orchestrationTimingCopy";
import { useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, SquareIcon, TerminalIcon } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { create } from "zustand";

import {
  CommandOutputPanel,
  useCommandOutputStreaming,
} from "~/components/chat/CommandOutputPanel";
import { ShellCommandBlock } from "~/components/chat/ShellCommandBlock";
import { tickTextContent } from "~/lib/tickTextContent";
import { useQuietThreadProjection, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { formatCommandIntentName, resolveCommandPresentation } from "./commandIntent";
import { RaylaneSubagentCard, type RaylaneSubagentSummary } from "./RaylaneSubagentCard";

export interface RaylaneBackgroundWorkProps {
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly turnItems: ThreadStructure["turnItems"];
  readonly stopDisabled: boolean;
  readonly stopping: boolean;
  readonly onStop: () => Promise<void>;
}

interface RaylaneCollabUiState {
  readonly collapsedByThread: Readonly<Record<string, boolean>>;
  readonly focusedAgentByThread: Readonly<Record<string, string | null>>;
  readonly setCollapsed: (threadKey: string, collapsed: boolean) => void;
  readonly setFocusedAgent: (threadKey: string, agentId: string | null) => void;
}

const useRaylaneCollabUiStore = create<RaylaneCollabUiState>((set) => ({
  collapsedByThread: {},
  focusedAgentByThread: {},
  setCollapsed: (threadKey, collapsed) =>
    set((state) => ({
      collapsedByThread: { ...state.collapsedByThread, [threadKey]: collapsed },
    })),
  setFocusedAgent: (threadKey, agentId) =>
    set((state) => ({
      collapsedByThread: { ...state.collapsedByThread, [threadKey]: false },
      focusedAgentByThread: { ...state.focusedAgentByThread, [threadKey]: agentId },
    })),
}));

export function focusRaylaneLiveAgent(threadKey: string, agentId: string): void {
  useRaylaneCollabUiStore.getState().setFocusedAgent(threadKey, agentId);
}

function toSummary(
  subagent: OrchestrationV2Subagent,
  environmentId: ScopedThreadRef["environmentId"],
): RaylaneSubagentSummary {
  return {
    id: subagent.id,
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
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  const threadKey = threadRef ? scopedThreadKey(threadRef) : "";
  const collapsed = useRaylaneCollabUiStore((s) => Boolean(s.collapsedByThread[threadKey]));
  const setCollapsed = useRaylaneCollabUiStore((s) => s.setCollapsed);
  const focusedAgentId = useRaylaneCollabUiStore((s) => s.focusedAgentByThread[threadKey]);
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
      activeAgents: [] as RaylaneSubagentSummary[],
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
  readonly isLiveTurnCommand: boolean;
}

const BackgroundProcessRow = memo(function BackgroundProcessRow({
  environmentId,
  processItem,
  stopDisabled,
  stopping,
  onStop,
}: {
  readonly environmentId: EnvironmentId;
  readonly processItem: LiveProcessItem;
  readonly stopDisabled: boolean;
  readonly stopping: boolean;
  readonly onStop: () => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [expanded, setExpanded] = useState(false);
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
          <button
            type="button"
            className="rl-btn-stop"
            disabled={stopDisabled}
            onClick={(event) => {
              event.stopPropagation();
              void onStop();
            }}
          >
            <SquareIcon size={9} fill="currentColor" aria-hidden />
            <span>{stopping ? gt("Stopping") : gt("Stop")}</span>
          </button>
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
  readonly onOpenThread: (threadId: ThreadId) => void;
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
  const canOperate = useEnvironmentScope(
    threadRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const [stoppingLive, setStoppingLive] = useState(false);
  const [thresholdNowMs, setThresholdNowMs] = useState(() => Date.now());

  const activeLiveCommands = (projection?.turnItems ?? []).flatMap((item) =>
    item.type === "command_execution" && (item.status === "running" || item.status === "pending")
      ? [item]
      : [],
  );
  let nextThresholdDelayMs: number | null = null;
  for (const item of activeLiveCommands) {
    const startedMs = item.startedAt
      ? DateTime.toEpochMillis(item.startedAt)
      : DateTime.toEpochMillis(item.updatedAt);
    const remaining = startedMs + LONG_LIVE_COMMAND_MS - thresholdNowMs;
    if (remaining > 0 && (nextThresholdDelayMs === null || remaining < nextThresholdDelayMs)) {
      nextThresholdDelayMs = remaining;
    }
  }
  // oxlint-disable-next-line cobyte/no-unreasoned-state-sync -- single timer wakes the tray once a live command crosses the 60s long-process threshold
  useEffect(() => {
    if (nextThresholdDelayMs === null) return;
    const timer = window.setTimeout(() => setThresholdNowMs(Date.now()), nextThresholdDelayMs + 50);
    return () => window.clearTimeout(timer);
  }, [nextThresholdDelayMs]);

  if (!threadRef || !projection) return null;

  const activeChildIds = new Set(
    activeAgents.flatMap((agent) => (agent.childThreadId !== null ? [agent.childThreadId] : [])),
  );
  const processItems: LiveProcessItem[] = [];
  const seenItemIds = new Set<string>();
  const seenNativeIds = new Set<string>();

  // 1. Long-running (>=60s) live commands inside the active turn.
  for (const item of activeLiveCommands) {
    const startedAtMs = item.startedAt
      ? DateTime.toEpochMillis(item.startedAt)
      : DateTime.toEpochMillis(item.updatedAt);
    if (thresholdNowMs - startedAtMs < LONG_LIVE_COMMAND_MS) continue;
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
      isLiveTurnCommand: true,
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
      isLiveTurnCommand: false,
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
  const resolvedFocusId = focusedAgentId === undefined ? defaultFocusedId : focusedAgentId;

  const stopLiveCommand = async () => {
    if (!canOperate || stoppingLive) return;
    setStoppingLive(true);
    try {
      await interruptTurn({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId },
      });
    } finally {
      setStoppingLive(false);
    }
  };

  return (
    <section
      className="rl-a-sheet"
      data-raylane-live-collab="true"
      data-raylane-live-processes={processItems.length > 0 ? "true" : undefined}
      data-collapsed={collapsed || undefined}
      aria-label={gt("Running")}
    >
      <div className="rl-a-sheet-hd">
        <div className="rl-a-sheet-hd-left">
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
        <button
          type="button"
          className="rl-btn-ghost"
          onClick={() => setCollapsed(threadKey, !collapsed)}
        >
          {collapsed ? gt("Expand") : gt("Collapse")}
        </button>
      </div>

      {!collapsed ? (
        <div className="rl-a-sheet-list">
          {processItems.map((processItem) => (
            <BackgroundProcessRow
              key={processItem.key}
              environmentId={threadRef.environmentId}
              processItem={processItem}
              stopDisabled={
                processItem.isLiveTurnCommand
                  ? !canOperate || stoppingLive
                  : (backgroundWork?.stopDisabled ?? true)
              }
              stopping={
                processItem.isLiveTurnCommand ? stoppingLive : (backgroundWork?.stopping ?? false)
              }
              onStop={
                processItem.isLiveTurnCommand
                  ? stopLiveCommand
                  : (backgroundWork?.onStop ?? (async () => {}))
              }
            />
          ))}

          {activeAgents.map((agent) => {
            const expanded = resolvedFocusId === agent.id;
            return (
              <RaylaneSubagentCard
                key={agent.id}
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
