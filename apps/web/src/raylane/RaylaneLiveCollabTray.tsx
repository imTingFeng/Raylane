import { scopedThreadKey } from "@cobyte/client-runtime/environment";
import type { ThreadStructure } from "@cobyte/client-runtime/state/shell";
import { commandDisplayText } from "@cobyte/client-runtime/work-log/command-label";
import {
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type ThreadId,
} from "@cobyte/contracts";
import { backgroundWorkHoldsCompletion } from "@cobyte/shared/orchestrationV2PendingBackgroundWork";
import { formatDuration } from "@cobyte/shared/orchestrationTimingCopy";
import { useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, SquareIcon, TerminalIcon } from "lucide-react";
import { memo, useState } from "react";
import { create } from "zustand";

import {
  CommandOutputPanel,
  useCommandOutputStreaming,
} from "~/components/chat/CommandOutputPanel";
import { ShellCommandBlock } from "~/components/chat/ShellCommandBlock";
import { tickTextContent } from "~/lib/tickTextContent";
import { useQuietThreadProjection, useQuietThreadShells } from "~/state/entities";
import { childThreadApprovalsAtom } from "~/state/threads";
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

const BackgroundProcessRow = memo(function BackgroundProcessRow({
  environmentId,
  threadId,
  task,
  turnItems,
  stopDisabled,
  stopping,
  onStop,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly task: OrchestrationV2PendingBackgroundTask;
  readonly turnItems: ThreadStructure["turnItems"];
  readonly stopDisabled: boolean;
  readonly stopping: boolean;
  readonly onStop: () => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [expanded, setExpanded] = useState(false);
  const streamsOutput = useCommandOutputStreaming(environmentId);

  const itemKey = task.nativeItemId ?? task.taskId;
  const item = turnItems.findLast((candidate) =>
    task.itemId === undefined
      ? (candidate.nativeItemRef?.nativeId || candidate.id) === itemKey
      : candidate.id === task.itemId,
  );
  const commandItem = item?.type === "command_execution" ? item : undefined;
  const commandText = task.command ?? commandItem?.input;
  const description = task.description?.trim();
  const label =
    description && description !== commandText?.trim()
      ? description
      : commandText
        ? commandDisplayText(commandText)
        : gt("Command", { $context: "title of a background shell command" });
  const waiting = backgroundWorkHoldsCompletion([task]);
  const startedAtMs = item?.startedAt
    ? DateTime.toEpochMillis(item.startedAt)
    : commandItem?.updatedAt
      ? DateTime.toEpochMillis(commandItem.updatedAt)
      : null;
  const outputItemId = task.itemId ?? commandItem?.id;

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
          <span>{waiting ? gt("Waiting") : gt("Running")}</span>
        </span>
        <span className="rl-proc-cmd">{label}</span>
        <div className="rl-a-right">
          {startedAtMs !== null ? (
            <span
              className="rl-time rl-proc-time"
              ref={tickTextContent(
                (nowMs) => formatDuration(Math.max(1_000, nowMs - startedAtMs), messages),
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
          {commandText ? (
            <div className="rl-proc-shell">
              <ShellCommandBlock command={commandText} />
            </div>
          ) : null}
          {outputItemId && streamsOutput && item?.status === "running" ? (
            <div className="rl-proc-output">
              <CommandOutputPanel
                environmentId={environmentId}
                threadId={task.sourceThreadId ?? item.threadId ?? threadId}
                itemId={outputItemId}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

/**
 * Scheme A persistent live tray seamlessly attached to the top of the main composer shell.
 * Hosts active L1/L2 subagents (with inline approvals & direct follow-up) plus prominent
 * live background process rows so nothing disappears while chatting with L0.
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
  const {
    threadKey,
    collapsed,
    setCollapsed,
    focusedAgentId,
    setFocusedAgent,
    approvals,
    activeAgents,
  } = useActiveCollabState(threadRef);

  const activeChildIds = new Set(
    activeAgents.flatMap((agent) => (agent.childThreadId !== null ? [agent.childThreadId] : [])),
  );
  const processTasks = (backgroundWork?.tasks ?? []).filter(
    (task) =>
      !(task.kind === "subagent" && task.childThreadId && activeChildIds.has(task.childThreadId)),
  );

  const totalCount = activeAgents.length + processTasks.length;
  if (!threadRef || totalCount === 0) return null;

  const defaultFocusedId =
    activeAgents.find(
      (agent) =>
        agent.childThreadId !== null &&
        approvals.some((entry) => entry.thread.threadId === agent.childThreadId),
    )?.id ??
    activeAgents[0]?.id ??
    null;
  const resolvedFocusId = focusedAgentId === undefined ? defaultFocusedId : focusedAgentId;

  return (
    <section
      className="rl-a-sheet"
      data-raylane-live-collab="true"
      data-raylane-live-processes={processTasks.length > 0 ? "true" : undefined}
      data-collapsed={collapsed || undefined}
      aria-label={gt("Running")}
    >
      <div className="rl-a-sheet-hd">
        <div className="rl-a-sheet-hd-left">
          <span
            className="rl-dot"
            data-kind={processTasks.length > 0 ? "proc" : "live"}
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
          {processTasks.map((task) => (
            <BackgroundProcessRow
              key={task.taskId}
              environmentId={threadRef.environmentId}
              threadId={threadRef.threadId}
              task={task}
              turnItems={backgroundWork?.turnItems ?? []}
              stopDisabled={backgroundWork?.stopDisabled ?? true}
              stopping={backgroundWork?.stopping ?? false}
              onStop={backgroundWork?.onStop ?? (async () => {})}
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
