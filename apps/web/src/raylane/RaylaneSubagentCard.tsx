import type { SideThreadOpenIntent } from "@raylane/client-runtime/side-thread";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { scopeThreadRef } from "@raylane/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@raylane/client-runtime/state/subagent-display";
import type { ChildThreadApproval } from "@raylane/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ThreadId,
} from "@raylane/contracts";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, Columns2Icon } from "lucide-react";
import { memo, useState } from "react";

import { AgentElapsed } from "~/components/chat/AgentElapsed";
import { ComposerPendingApprovalActions } from "~/components/chat/ComposerPendingApprovalActions";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatCompactModelName, resolveModelBrand } from "./modelAccent";
import { useRaylaneJumpStore } from "./RaylaneGitBranch";
import { RaylaneMiniChildWindow } from "./RaylaneMiniChildWindow";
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

function headText(raw: string, maxChars = 220): string {
  const single = raw.replace(/\s+/gu, " ").trim();
  if (single.length <= maxChars) return single;
  return `${single.slice(0, maxChars).trimEnd()}…`;
}

function CompactChildApproval({ entry }: { readonly entry: ChildThreadApproval }) {
  const gt = useGT();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;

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
  readonly onOpenThread?: ((threadId: ThreadId, intent?: SideThreadOpenIntent) => void) | undefined;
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
  const nodeId = showReturnedPreview ? `subagent-merge:${agent.id}` : `subagent-fork:${agent.id}`;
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
  const trigger = useSideThreadTrigger();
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
            origin: isProviderNativeSubagentThread(shell.source) ? "provider_native" : "app_owned",
          }}
        />
      );
    });

  if (variant === "event") {
    return (
      <div
        className={nested ? "rl-sub-event" : "rl-b-event"}
        data-v2-item-type={dataItemType}
        data-raylane-node={nested ? undefined : nodeId}
        data-raylane-branch-id={nested ? undefined : agent.id}
        data-returned={showReturnedPreview && agent.status === "completed" ? "true" : undefined}
        data-failed={agent.status === "failed" ? "true" : undefined}
        data-open={expanded || undefined}
      >
        <div
          className="rl-b-event-hd"
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest("button")) onToggle();
          }}
          onKeyDown={(event) => {
            if (
              event.target === event.currentTarget &&
              (event.key === "Enter" || event.key === " ")
            ) {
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
                aria-label={gt("Open {title}", { title: agent.title || title })}
                {...trigger((intent) => onOpenThread(agent.childThreadId!, intent))}
              >
                <Columns2Icon size={12} aria-hidden />
              </button>
            ) : null}
            <span className="rl-chev" aria-hidden>
              {expanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            </span>
          </span>
        </div>

        {previewText && !expanded ? <div className="rl-b-summary">{previewText}</div> : null}

        {expanded ? (
          <div className="rl-b-detail">
            <RaylaneMiniChildWindow
              childRef={childRef}
              title={title}
              modelLabel={modelLabel}
              fallbackProgress={agent.progress}
              fallbackResult={agent.result}
              status={agent.status}
              approvals={ownApprovals}
              canReply={agent.origin !== "provider_native" && agent.childThreadId !== null}
              onOpenThread={onOpenThread}
            />
          </div>
        ) : null}

        {renderNestedL2s()}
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
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest("button")) onToggle();
          }}
          onKeyDown={(event) => {
            if (
              event.target === event.currentTarget &&
              (event.key === "Enter" || event.key === " ")
            ) {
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
              <CompactChildApproval entry={firstApproval} />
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
                aria-label={gt("Open {title}", { title: agent.title || title })}
                {...trigger((intent) => onOpenThread(agent.childThreadId!, intent))}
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
            <RaylaneMiniChildWindow
              childRef={childRef}
              title={title}
              modelLabel={modelLabel}
              fallbackProgress={agent.progress}
              fallbackResult={agent.result}
              status={agent.status}
              approvals={ownApprovals}
              canReply={agent.origin !== "provider_native" && agent.childThreadId !== null}
              onOpenThread={onOpenThread}
            />
          </div>
        ) : null}
      </div>

      {renderNestedL2s()}
    </>
  );
});
