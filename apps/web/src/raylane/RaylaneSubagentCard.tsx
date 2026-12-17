import { scopeThreadRef } from "@cobyte/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@cobyte/client-runtime/state/runtime";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@cobyte/client-runtime/state/subagent-display";
import type { ChildThreadApproval } from "@cobyte/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ScopedThreadRef,
  type ThreadId,
} from "@cobyte/contracts";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, Columns2Icon } from "lucide-react";
import { memo, useState, type FormEvent } from "react";

import { AgentElapsed } from "~/components/chat/AgentElapsed";
import { ComposerPendingApprovalActions } from "~/components/chat/ComposerPendingApprovalActions";
import { newMessageId } from "~/lib/utils";
import { useQuietThreadShells, useThreadProjection } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "~/types";
import { formatCompactModelName, resolveModelBrand } from "./modelAccent";
import { jumpToRaylaneNode, RaylaneGitNode, useRaylaneJumpStore } from "./RaylaneGitBranch";
import { RaylaneModelIcon } from "./RaylaneModelIcon";

export interface RaylaneSubagentSummary {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly childThreadId: ThreadId | null;
  readonly driver?: ProviderDriverKind | undefined;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly model?: string | null | undefined;
  readonly title: string;
  readonly status: OrchestrationV2Subagent["status"];
  readonly progress?: string | undefined;
  readonly result?: string | null | undefined;
  readonly startedAt: DateTime.Utc | string | null | undefined;
  readonly completedAt: DateTime.Utc | string | null | undefined;
  readonly origin?: OrchestrationV2Subagent["origin"] | undefined;
}

function isoString(value: DateTime.Utc | string | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : DateTime.formatIso(value);
}

function basename(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/");
  return parts.at(-1) || path;
}

function tailText(raw: string, maxChars = 480): string {
  const trimmed = raw.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `…${trimmed.slice(trimmed.length - maxChars).trimStart()}`;
}

function headText(raw: string, maxChars = 220): string {
  const single = raw.replace(/\s+/gu, " ").trim();
  if (single.length <= maxChars) return single;
  return `${single.slice(0, maxChars).trimEnd()}…`;
}

function summarizeTurnItems(items: ReadonlyArray<OrchestrationV2TurnItem>) {
  const readTargets: string[] = [];
  const fileChanges = new Map<string, { additions: number; deletions: number }>();
  let latestCommand: { input: string; output?: string; status: string } | null = null;
  let latestAssistant: string | null = null;
  let latestReasoning: string | null = null;
  let latestError: string | null = null;

  for (const item of items) {
    switch (item.type) {
      case "file_search":
        if (item.pattern) readTargets.push(item.pattern);
        break;
      case "dynamic_tool": {
        const name = (item.toolName ?? "").toLowerCase();
        if (name.includes("read") || name.includes("search") || name.includes("grep")) {
          readTargets.push(item.toolName ?? "read");
        }
        break;
      }
      case "file_change": {
        const label = basename(item.fileName);
        const prev = fileChanges.get(label) ?? { additions: 0, deletions: 0 };
        fileChanges.set(label, {
          additions: prev.additions + (item.additions ?? 0),
          deletions: prev.deletions + (item.deletions ?? 0),
        });
        break;
      }
      case "command_execution":
        latestCommand = {
          input: item.input.trim(),
          ...(item.output !== undefined ? { output: item.output } : {}),
          status: item.status,
        };
        break;
      case "assistant_message":
        if (item.text.trim().length > 0) latestAssistant = item.text.trim();
        break;
      case "reasoning":
        if (item.text.trim().length > 0) latestReasoning = item.text.trim();
        break;
      case "error":
        if (item.title?.trim()) latestError = item.title.trim();
        break;
    }
  }

  return {
    readCount: readTargets.length,
    readSample: [...new Set(readTargets)].slice(-3),
    fileChanges: [...fileChanges.entries()].slice(-5),
    latestCommand,
    latestAssistant,
    latestReasoning,
    latestError,
  };
}

function InlineChildApproval({
  entry,
  compact = false,
}: {
  readonly entry: ChildThreadApproval;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;

  if (compact) {
    return (
      <div className="rl-inline-approve" onClick={(event) => event.stopPropagation()}>
        <span className="rl-dot" data-kind="warn" aria-hidden />
        <ComposerPendingApprovalActions
          presentation="inline"
          requestId={approval.requestId}
          isResponding={busy}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || busy) return;
            setBusy(true);
            setError(null);
            const res = await respond({
              environmentId: entry.thread.environmentId,
              input: { threadId: entry.thread.threadId, requestId, decision },
            });
            if (res._tag === "Failure" && !isAtomCommandInterrupted(res)) {
              const failure = squashAtomCommandFailure(res);
              setError(failure instanceof Error ? failure.message : gt("Failed"));
            }
            setBusy(false);
            return res;
          }}
        />
        {error ? <span className="rl-err-inline">{error}</span> : null}
      </div>
    );
  }

  return (
    <div className="rl-approve-bar">
      <div className="rl-approve-copy">
        <span className="rl-approve-title">
          <span className="rl-dot" data-kind="warn" aria-hidden />
          <strong>{gt("Approval needed")}</strong>
        </span>
        <span className="rl-approve-detail">{approval.detail || approval.requestKind}</span>
      </div>
      <div className="rl-approve-actions">
        <ComposerPendingApprovalActions
          presentation="inline"
          requestId={approval.requestId}
          isResponding={busy}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || busy) return;
            setBusy(true);
            setError(null);
            const res = await respond({
              environmentId: entry.thread.environmentId,
              input: { threadId: entry.thread.threadId, requestId, decision },
            });
            if (res._tag === "Failure" && !isAtomCommandInterrupted(res)) {
              const failure = squashAtomCommandFailure(res);
              setError(failure instanceof Error ? failure.message : gt("Failed"));
            }
            setBusy(false);
            return res;
          }}
        />
      </div>
      {error ? <div className="rl-err-line">{error}</div> : null}
    </div>
  );
}

/** Mounted only when a card/event is expanded so collapsed rows stay zero-cost. */
const ExpandedChildStream = memo(function ExpandedChildStream({
  childRef,
  modelLabel,
  fallbackProgress,
  fallbackResult,
  status,
  approvals,
  canReply,
  hideDuplicateShortResult,
}: {
  readonly childRef: ScopedThreadRef | null;
  readonly modelLabel: string | null;
  readonly fallbackProgress?: string | undefined;
  readonly fallbackResult?: string | null | undefined;
  readonly status: OrchestrationV2Subagent["status"];
  readonly approvals: ReadonlyArray<ChildThreadApproval>;
  readonly canReply: boolean;
  readonly hideDuplicateShortResult: boolean;
}) {
  const gt = useGT();
  const thread = useThreadProjection(childRef);
  const canOperate = useEnvironmentScope(
    childRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const items = thread?.projection.turnItems ?? [];
  const summary = summarizeTurnItems(items);
  const settled =
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted";
  const fullResult = summary.latestAssistant?.trim() || fallbackResult?.trim() || null;
  const showFullResult =
    fullResult !== null &&
    (!hideDuplicateShortResult || fullResult.length > 140 || fullResult !== fallbackResult?.trim());

  const liveOutput =
    summary.latestCommand !== null
      ? {
          caption: summary.latestCommand.input,
          text:
            summary.latestCommand.output?.trim() ||
            (summary.latestCommand.status === "running" ? gt("Running") : gt("Done")),
        }
      : summary.latestAssistant && !settled
        ? { caption: gt("Output"), text: summary.latestAssistant }
        : summary.latestReasoning
          ? { caption: gt("Summary"), text: summary.latestReasoning }
          : fallbackProgress?.trim() && !settled
            ? { caption: gt("Running"), text: fallbackProgress.trim() }
            : null;

  const handleSend = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!childRef || !text || !canOperate || sending) return;
    setSending(true);
    try {
      const res = await startTurn({
        environmentId: childRef.environmentId,
        input: {
          threadId: childRef.threadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          runtimeMode: thread?.projection.thread.runtimeMode ?? DEFAULT_RUNTIME_MODE,
          interactionMode: DEFAULT_INTERACTION_MODE,
          dispatchMode: "queue",
        },
      });
      if (res._tag === "Success") setDraft("");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rl-stream-body">
      {modelLabel || summary.readCount > 0 || summary.fileChanges.length > 0 ? (
        <div className="rl-trail-line">
          {modelLabel ? <span className="rl-trail-model">{modelLabel}</span> : null}
          {summary.readCount > 0 ? (
            <span className="rl-trail-part">
              <span className="rl-trail-key">{gt("Read")}</span>
              {summary.readSample.map((target) => (
                <code key={target} className="rl-ftok">
                  {target}
                </code>
              ))}
              {summary.readCount > summary.readSample.length ? (
                <span className="rl-trail-mut">
                  +{summary.readCount - summary.readSample.length}
                </span>
              ) : null}
            </span>
          ) : null}
          {summary.fileChanges.length > 0 ? (
            <span className="rl-trail-part">
              <span className="rl-trail-key">{gt("Changes")}</span>
              {summary.fileChanges.map(([file, counts]) => (
                <span key={file} className="rl-file-chip">
                  <code className="rl-ftok">{file}</code>
                  {counts.additions > 0 ? <em className="rl-dp">+{counts.additions}</em> : null}
                  {counts.deletions > 0 ? <em className="rl-dm">−{counts.deletions}</em> : null}
                </span>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}

      {liveOutput ? (
        <div className="rl-stream-quote">
          <span className="rl-stream-cap">{tailText(liveOutput.caption, 88)}</span>
          <div className="rl-stream-text">{tailText(liveOutput.text, 560)}</div>
        </div>
      ) : null}

      {showFullResult ? <div className="rl-full-result">{tailText(fullResult, 900)}</div> : null}

      {summary.latestError ? <div className="rl-err-line">{summary.latestError}</div> : null}

      {approvals.map((entry) => (
        <InlineChildApproval
          key={`${entry.thread.threadId}:${entry.approval.requestId}`}
          entry={entry}
        />
      ))}

      {canReply && childRef && canOperate ? (
        <form className="rl-quiet-reply" onSubmit={(e) => void handleSend(e)}>
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={gt("Send")}
            disabled={sending}
          />
          <button
            type="submit"
            className="rl-btn-ghost"
            disabled={sending || draft.trim().length === 0}
          >
            {gt("Send")}
          </button>
        </form>
      ) : null}
    </div>
  );
});

function statusTextOf(
  status: OrchestrationV2Subagent["status"],
  hasApprovals: boolean,
  gt: ReturnType<typeof useGT>,
): string {
  if (hasApprovals) return gt("Approval needed");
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

export const RaylaneSubagentCard = memo(function RaylaneSubagentCard({
  agent,
  variant = "tray",
  expanded,
  onToggle,
  onOpenThread,
  onFocusLive,
  approvals,
  nested = false,
  showL2Children = false,
  eventVerb,
  eventTimestamp,
  showReturnedPreview = false,
  dataItemType,
}: {
  readonly agent: RaylaneSubagentSummary;
  readonly variant?: "tray" | "event";
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onOpenThread?: ((threadId: ThreadId) => void) | undefined;
  readonly onFocusLive?: ((subagentId: string) => void) | undefined;
  readonly approvals: ReadonlyArray<ChildThreadApproval>;
  readonly nested?: boolean;
  readonly showL2Children?: boolean;
  readonly eventVerb?: string | undefined;
  readonly eventTimestamp?: string | undefined;
  readonly showReturnedPreview?: boolean;
  readonly dataItemType?: string | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [l2ExpandedOverrides, setL2ExpandedOverrides] = useState<Readonly<Record<string, boolean>>>(
    () => ({}),
  );
  const allShells = useQuietThreadShells();
  const gitKind = showReturnedPreview ? "merge" : "fork";
  const nodeId = `subagent-${gitKind}:${agent.id}`;
  const jumpRequestSeq = useRaylaneJumpStore((state) =>
    state.targetNodeId === nodeId ? state.requestSeq : 0,
  );
  const [revealedJumpSeq, setRevealedJumpSeq] = useState(0);
  if (jumpRequestSeq > 0 && jumpRequestSeq !== revealedJumpSeq) {
    setRevealedJumpSeq(jumpRequestSeq);
    if (!expanded) onToggle();
  }

  const childRef =
    agent.childThreadId !== null ? scopeThreadRef(agent.environmentId, agent.childThreadId) : null;
  const ownApprovals =
    agent.childThreadId === null
      ? []
      : approvals.filter((entry) => entry.thread.threadId === agent.childThreadId);

  const l2Shells =
    showL2Children && agent.childThreadId !== null
      ? allShells.filter(
          (shell) =>
            shell.environmentId === agent.environmentId &&
            shell.archivedAt === null &&
            shell.deletedAt === null &&
            shell.lineage.parentThreadId === agent.childThreadId,
        )
      : [];

  const brand = resolveModelBrand({
    model: agent.model,
    driver: agent.driver,
    providerInstanceId: agent.providerInstanceId,
  });
  const modelLabel = formatCompactModelName(agent.model);
  const title = formatSubagentDisplayTitle(agent.title || gt("Subagent"));
  const active = isOrchestrationV2WorkActive(agent.status) || ownApprovals.length > 0;
  const stText = statusTextOf(agent.status, ownApprovals.length > 0, gt);
  const rawPreview = showReturnedPreview ? agent.result?.trim() || null : null;
  const previewText = rawPreview ? headText(rawPreview, 240) : null;
  const compactMeta =
    !expanded && !showReturnedPreview
      ? subagentCardDetail(
          active
            ? agent.progress?.trim() || agent.result?.trim() || null
            : agent.result?.trim() || agent.progress?.trim() || null,
          messages,
        )
      : null;

  const timing = {
    status: agent.status,
    startedAt: isoString(agent.startedAt),
    completedAt: isoString(agent.completedAt),
  };

  const renderNestedL2s = () =>
    l2Shells.map((shell) => {
      const l2Status: OrchestrationV2Subagent["status"] =
        shell.runtime?.status === "running" ||
        shell.runtime?.status === "starting" ||
        shell.runtime?.status === "preparing" ||
        shell.runtime?.status === "queued"
          ? "running"
          : shell.runtime?.status === "waiting"
            ? "waiting"
            : shell.runtime?.status === "failed"
              ? "failed"
              : shell.runtime?.status === "idle"
                ? "idle"
                : "completed";
      const l2Key = `${shell.environmentId}:${shell.id}`;
      const l2Expanded = l2ExpandedOverrides[l2Key] ?? false;
      return (
        <RaylaneSubagentCard
          key={l2Key}
          variant={variant}
          nested
          expanded={l2Expanded}
          onToggle={() =>
            setL2ExpandedOverrides((prev) => ({
              ...prev,
              [l2Key]: !l2Expanded,
            }))
          }
          onOpenThread={onOpenThread}
          approvals={approvals}
          agent={{
            id: l2Key,
            environmentId: shell.environmentId,
            childThreadId: shell.id,
            providerInstanceId: shell.providerInstanceId,
            model: shell.modelSelection?.model,
            title: shell.title,
            status: l2Status,
            startedAt: shell.latestRun?.startedAt ?? shell.createdAt,
            completedAt: shell.latestRun?.completedAt ?? null,
            origin: "app_owned",
          }}
        />
      );
    });

  if (variant === "event") {
    const tooltipMeta = [modelLabel, eventVerb ?? stText, eventTimestamp]
      .filter(Boolean)
      .join(" · ");
    const tooltipDetail = previewText ?? compactMeta;
    const handleGitNodeJump = () => {
      if (gitKind === "fork") {
        if (active && onFocusLive) {
          onFocusLive(agent.id);
          const tray = document.querySelector('[data-raylane-live-collab="true"]');
          tray?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          return;
        }
        const jumped = jumpToRaylaneNode(`subagent-merge:${agent.id}`, { branchId: agent.id });
        if (!jumped) onToggle();
        return;
      }
      const jumped = jumpToRaylaneNode(`subagent-fork:${agent.id}`, { branchId: agent.id });
      if (!jumped) onToggle();
    };

    const body = (
      <div
        className={nested ? "rl-sub-event" : "rl-b-event"}
        data-v2-item-type={nested ? dataItemType : undefined}
        data-returned={showReturnedPreview && agent.status === "completed" ? "true" : undefined}
        data-failed={agent.status === "failed" ? "true" : undefined}
        data-open={expanded || undefined}
      >
        <div
          className="rl-b-event-hd"
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={onToggle}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onToggle();
            }
          }}
        >
          <RaylaneModelIcon brand={brand} />
          {eventVerb ? <span className="rl-b-verb">{eventVerb}</span> : null}
          <span className="rl-b-title">{title}</span>
          {compactMeta ? <span className="rl-b-note">{compactMeta}</span> : null}
          <span className="rl-b-right">
            {ownApprovals.length > 0 ? (
              <span className="rl-dot" data-kind="warn" aria-hidden />
            ) : null}
            {!eventVerb ? <span>{stText}</span> : null}
            <span className="rl-time">{eventTimestamp ?? <AgentElapsed agent={timing} />}</span>
            {onOpenThread && agent.childThreadId !== null ? (
              <button
                type="button"
                className="rl-icon-xs"
                aria-label={gt("Open thread")}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenThread(agent.childThreadId!);
                }}
              >
                <Columns2Icon size={12} aria-hidden />
              </button>
            ) : null}
            <span className="rl-chev" aria-hidden>
              {expanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            </span>
          </span>
        </div>

        {previewText ? <div className="rl-b-summary">{previewText}</div> : null}

        {expanded ? (
          <div className="rl-b-detail">
            <ExpandedChildStream
              childRef={childRef}
              modelLabel={modelLabel}
              fallbackProgress={agent.progress}
              fallbackResult={agent.result}
              status={agent.status}
              approvals={ownApprovals}
              canReply={agent.origin !== "provider_native" && agent.childThreadId !== null}
              hideDuplicateShortResult={previewText !== null}
            />
          </div>
        ) : null}

        {renderNestedL2s()}
      </div>
    );

    if (nested) return body;

    return (
      <div
        className="rl-git-row"
        data-v2-item-type={dataItemType}
        data-raylane-node={nodeId}
        data-raylane-branch-id={agent.id}
      >
        <RaylaneGitNode
          kind={gitKind}
          brand={brand}
          active={active}
          failed={agent.status === "failed"}
          tooltipTitle={title}
          tooltipMeta={tooltipMeta}
          tooltipDetail={tooltipDetail}
          ariaLabel={title}
          onJump={handleGitNodeJump}
        />
        <div className="rl-git-content">{body}</div>
      </div>
    );
  }

  // variant === "tray" (Scheme A composer-attached live sheet)
  const firstApproval = ownApprovals[0] ?? null;
  return (
    <>
      <div
        className={nested ? "rl-a-l2" : "rl-a-item"}
        data-open={expanded || undefined}
        data-active={active || undefined}
        data-attention={ownApprovals.length > 0 || undefined}
      >
        <div
          className="rl-a-item-hd"
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={onToggle}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onToggle();
            }
          }}
        >
          <RaylaneModelIcon brand={brand} />
          <span className="rl-a-title">{title}</span>
          {!expanded && firstApproval ? (
            <span className="rl-a-meta">
              · {firstApproval.approval.detail || firstApproval.approval.requestKind}
            </span>
          ) : compactMeta ? (
            <span className="rl-a-meta">· {compactMeta}</span>
          ) : null}

          <div className="rl-a-right">
            {!expanded && firstApproval ? (
              <InlineChildApproval entry={firstApproval} compact />
            ) : (
              <>
                {active && ownApprovals.length === 0 ? (
                  <span className="rl-dot" data-kind="live" aria-hidden />
                ) : null}
                <span>{stText}</span>
                <span className="rl-time">
                  <AgentElapsed agent={timing} />
                </span>
              </>
            )}
            {onOpenThread && agent.childThreadId !== null ? (
              <button
                type="button"
                className="rl-icon-xs"
                aria-label={gt("Open thread")}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenThread(agent.childThreadId!);
                }}
              >
                <Columns2Icon size={12} aria-hidden />
              </button>
            ) : null}
            <span className="rl-chev" aria-hidden>
              {expanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            </span>
          </div>
        </div>

        {expanded ? (
          <div className="rl-a-body">
            <ExpandedChildStream
              childRef={childRef}
              modelLabel={modelLabel}
              fallbackProgress={agent.progress}
              fallbackResult={agent.result}
              status={agent.status}
              approvals={ownApprovals}
              canReply={agent.origin !== "provider_native" && agent.childThreadId !== null}
              hideDuplicateShortResult={false}
            />
          </div>
        ) : null}
      </div>

      {renderNestedL2s()}
    </>
  );
});
