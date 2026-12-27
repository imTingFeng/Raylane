import { scopeThreadRef } from "@raylane/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type FamilyCollaborationNode,
  type FamilyCollaborationRemoteChild,
  type ScopedThreadRef,
  type ThreadId,
} from "@raylane/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { AlertTriangleIcon, ChevronDownIcon, ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useUiLanguage } from "../../i18n/useUiLanguage";
import { useEnvironmentProviders } from "../../state/environments";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  buildNodeSubCoordinatorToggleMode,
  canToggleNodeSubCoordinator,
  resolveOverviewNodeCoordinatorView,
} from "./familyCollaborationOverview.logic";

function formatFailureMessage(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message.trim().length > 0) {
    return cause.message;
  }
  return fallback;
}

function RemoteChildLink({
  parentRef,
  remote,
}: {
  readonly parentRef: ScopedThreadRef;
  readonly remote: FamilyCollaborationRemoteChild;
}) {
  const opener = useLinkedThreadOpener(
    parentRef,
    remote.remoteThreadId === null
      ? undefined
      : {
          environmentId: remote.targetEnvironmentId,
          threadId: remote.remoteThreadId,
          label: remote.targetEnvironmentId,
        },
    remote.title,
  );
  if (!opener) return <div>{remote.title}</div>;
  // The delegating node may not be the active thread, so its panel may be off screen.
  return (
    <button
      type="button"
      className="block text-left text-primary hover:underline"
      onClick={() => opener.open("main")}
    >
      {remote.title}
    </button>
  );
}

export function FamilyCollaborationOverviewPanel({
  threadRef,
}: {
  readonly threadRef: ScopedThreadRef;
}) {
  const { text: uiText } = useUiLanguage();
  const gt = useGT();
  const navigate = useNavigate();
  const settings = useEnvironmentSettings(threadRef.environmentId);
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(threadRef.environmentId) ?? [];
  const [includeSummary, setIncludeSummary] = useState(false);
  const [stoppingThreadId, setStoppingThreadId] = useState<ThreadId | null>(null);
  const [togglingCoordinatorThreadId, setTogglingCoordinatorThreadId] = useState<ThreadId | null>(
    null,
  );

  const query = useEnvironmentQuery(
    orchestrationEnvironment.familyCollaborationOverview({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        ...(includeSummary ? { includeSummary: true } : {}),
      },
    }),
  );

  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    label: "stop thread in collaboration overview",
    reportFailure: false,
    reportDefect: false,
  });

  const setCoordinatorMode = useAtomCommand(threadEnvironment.setCoordinatorMode, {
    label: "toggle sub-coordinator mode in collaboration overview",
    reportFailure: false,
    reportDefect: false,
  });

  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const [expandedNodeIds, setExpandedNodeIds] = useState<ReadonlySet<ThreadId>>(() => new Set());
  const toggleNodeExpanded = (threadId: ThreadId) => {
    setExpandedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(threadId)) {
        next.delete(threadId);
      } else {
        next.add(threadId);
      }
      return next;
    });
  };

  const handleSelectThread = (targetThreadId: ThreadId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(threadRef.environmentId, targetThreadId)),
    });
  };

  const handleStopNode = async (node: FamilyCollaborationNode) => {
    if (!canOperate || !node.canStop || stoppingThreadId !== null) return;
    setStoppingThreadId(node.threadId);
    const hasActiveTaskBeforeChildRun =
      node.activeRunId === null &&
      node.queuedMessageCount === 0 &&
      (node.taskStatus === "queued" ||
        node.taskStatus === "running" ||
        node.taskStatus === "blocked");
    const input =
      hasActiveTaskBeforeChildRun && node.parentThreadId !== null && node.delegatedTaskId !== null
        ? { threadId: node.parentThreadId, subagentId: node.delegatedTaskId }
        : { threadId: node.threadId };
    const result = await interruptTurn({
      environmentId: threadRef.environmentId,
      input,
    });
    setStoppingThreadId(null);
    if (result._tag === "Success") {
      query.refresh();
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: formatFailureMessage(squashAtomCommandFailure(result), gt("Could not stop thread")),
      });
    }
  };

  const handleToggleSubCoordinator = async (node: FamilyCollaborationNode) => {
    if (!canOperate || !canToggleNodeSubCoordinator(node) || togglingCoordinatorThreadId !== null)
      return;
    setTogglingCoordinatorThreadId(node.threadId);
    const rootCoordinatorMode =
      query.data?.nodes.find((candidate) => candidate.depth === 0)?.coordinatorMode ?? null;
    const nextMode = buildNodeSubCoordinatorToggleMode({
      node,
      rootCoordinatorMode,
      defaultTemplateId: settings.defaultCoordinatorRoleTemplateId,
    });
    const result = await setCoordinatorMode({
      environmentId: threadRef.environmentId,
      input: {
        threadId: node.threadId,
        coordinatorMode: nextMode,
        createdAt: new Date().toISOString(),
      },
    });
    setTogglingCoordinatorThreadId(null);
    if (result._tag === "Success") {
      query.refresh();
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: formatFailureMessage(
          squashAtomCommandFailure(result),
          gt("Could not update Sub-Coordinator mode"),
        ),
      });
    }
  };

  if (query.data === null && query.isPending) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Spinner size="sm" />
        <span>{gt("Loading collaboration tree...")}</span>
      </div>
    );
  }

  if (query.data === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <AlertTriangleIcon className="size-5 text-destructive" aria-hidden />
        <p className="text-xs text-muted-foreground">
          {query.error ?? gt("Could not load multi-agent collaboration overview.")}
        </p>
        <Button type="button" size="xs" variant="outline" onClick={query.refresh}>
          <RefreshCwIcon className="size-3" aria-hidden />
          {gt("Retry")}
        </Button>
      </div>
    );
  }

  const overview = query.data;
  const statusLabels = {
    running: gt("Running"),
    waiting_approval: gt("Waiting approval"),
    waiting_input: gt("Waiting input"),
    queue_paused: gt("Queue paused"),
    awaiting_initial_send: gt("Awaiting first send"),
    error: gt("Error"),
    archived: gt("Archived"),
    idle: gt("Idle"),
    queued: gt("Queued"),
    blocked: gt("Blocked"),
    completed: gt("Completed"),
    failed: gt("Failed"),
    cancelled: gt("Cancelled"),
    interrupted: gt("Interrupted"),
    draft: gt("Draft"),
    none: gt("None"),
    awaiting_delivery: gt("Awaiting delivery"),
    pending_merge_back: gt("Awaiting bring back"),
    bound_merge_back: gt("Bound to next parent turn"),
    interim_reported: gt("Interim reported"),
    delivered: gt("Delivered"),
    acknowledged: gt("Acknowledged"),
    superseded: gt("Superseded"),
  } as const;
  const l0 = overview.nodes.filter((node) => node.depth === 0).length;
  const l1 = overview.nodes.filter((node) => node.depth === 1).length;
  const l2 = overview.nodes.length - l0 - l1;

  return (
    <div data-testid="family-collaboration-overview" className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs">
        <span data-testid="collaboration-topology-counts">
          L0: {l0} · L1: {l1} · L2: {l2}
          {overview.sideChats.length > 0
            ? ` · ${gt("Side chats")}: ${overview.sideChats.length}`
            : ""}
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-testid="collaboration-summary-trigger"
            onClick={() => (includeSummary ? query.refresh() : setIncludeSummary(true))}
            disabled={query.isPending && includeSummary}
          >
            {overview.summary ? gt("Refresh summary") : gt("Generate summary")}
          </Button>
          {includeSummary ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setIncludeSummary(false)}
            >
              {gt("Hide")}
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            data-testid="collaboration-refresh"
            aria-label={gt("Refresh collaboration tree")}
            onClick={query.refresh}
            disabled={query.isPending}
          >
            <RefreshCwIcon className="size-3.5" aria-hidden />
          </Button>
        </div>
        {overview.readOnlyGuaranteed ? (
          <span data-testid="collaboration-readonly-badge" className="text-muted-foreground">
            {gt("Read-only · does not acknowledge deliveries")}
          </span>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 text-xs">
        {query.error ? (
          <p role="alert" className="py-2 text-error">
            {query.error}
          </p>
        ) : null}
        {overview.summary ? (
          <section className="space-y-2 border-b py-3">
            <h3 className="font-medium">{gt("Dynamic Family Summary")}</h3>
            <pre className="font-sans whitespace-pre-wrap wrap-anywhere">
              {overview.summary.markdownDigest}
            </pre>
          </section>
        ) : null}
        {overview.nodes.map((node) => {
          const expanded = expandedNodeIds.has(node.threadId);
          const coordinator = resolveOverviewNodeCoordinatorView({
            node,
            projectId: overview.projectId,
            settings,
            providers,
            uiText,
          });
          const enabled = node.coordinatorMode?.enabled === true;
          return (
            <section
              key={node.threadId}
              className="space-y-1.5 border-b py-3 last:border-0"
              style={{ paddingInlineStart: `${Math.min(node.depth, 3) * 0.75}rem` }}
            >
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-testid={`collaboration-node-expand-${node.threadId}`}
                  aria-expanded={expanded}
                  aria-label={
                    expanded
                      ? gt("Collapse {title}", { title: node.title })
                      : gt("Expand {title}", { title: node.title })
                  }
                  onClick={() => toggleNodeExpanded(node.threadId)}
                >
                  {expanded ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
                </Button>
                <span className="font-mono text-muted-foreground">L{node.depth}</span>
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left text-sm font-medium wrap-anywhere hover:underline"
                  data-testid={`collaboration-node-open-${node.threadId}`}
                  onClick={() => handleSelectThread(node.threadId)}

                  aria-current={node.isCurrentThread ? "page" : undefined}
                >
                  {node.title}
                </button>
                {canOperate && node.canStop ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive-outline"
                    data-testid={`collaboration-node-stop-${node.threadId}`}
                    onClick={() => void handleStopNode(node)}
                    disabled={stoppingThreadId !== null}
                  >
                    {stoppingThreadId === node.threadId ? <Spinner aria-hidden size="xs" /> : null}
                    {gt("Stop")}
                  </Button>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                <span>{statusLabels[node.sessionStatus]}</span>
                {node.taskStatus !== "none" && node.taskStatus !== node.sessionStatus ? (
                  <span>· {statusLabels[node.taskStatus]}</span>
                ) : null}
                {node.deliveryStatus !== "none" ? (
                  <span>· {statusLabels[node.deliveryStatus]}</span>
                ) : null}
                {canOperate && canToggleNodeSubCoordinator(node) ? (
                  <Button
                    type="button"
                    size="xs"
                    variant={enabled ? "secondary" : "outline"}
                    data-testid={`collaboration-node-toggle-subcoordinator-${node.threadId}`}
                    aria-pressed={enabled}
                    aria-label={
                      enabled
                        ? gt("Disable Sub-Coordinator (L1)")
                        : gt("Enable Sub-Coordinator (L1)")
                    }
                    disabled={togglingCoordinatorThreadId !== null}
                    onClick={() => void handleToggleSubCoordinator(node)}
                  >
                    {togglingCoordinatorThreadId === node.threadId ? (
                      <Spinner aria-hidden size="xs" />
                    ) : null}
                    {gt("Sub-Coordinator")}
                  </Button>
                ) : null}
              </div>
              {node.blockingReason ? (
                <p className="text-warning-foreground">{node.blockingReason}</p>
              ) : null}
              {coordinator ? (
                <div className="flex flex-wrap gap-x-2 gap-y-1 text-primary">
                  <span data-testid={`collaboration-node-coordinator-${node.threadId}`}>
                    {coordinator.roleLabel}: {coordinator.templateName}
                  </span>
                  {coordinator.sceneMode === "general" ? (
                    <span data-testid={`collaboration-node-scene-${node.threadId}`}>
                      {coordinator.sceneModeLabel}
                    </span>
                  ) : null}
                  {coordinator.overrideSummary ? (
                    <span data-testid={`collaboration-node-overrides-${node.threadId}`}>
                      {coordinator.overrideSummary}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {expanded ? (
                <div className="space-y-1.5 rounded-md bg-muted/40 p-2 wrap-anywhere">
                  <div className="text-muted-foreground">
                    {node.modelSelection.instanceId}/{node.modelSelection.model}
                  </div>
                  {coordinator ? (
                    <div data-testid={`collaboration-node-coordinator-details-${node.threadId}`}>
                      {coordinator.resolvedTiers.map((tier) => (
                        <div
                          key={tier.tier}
                          data-testid={`collaboration-node-coordinator-tier-${node.threadId}-${tier.tier}`}
                        >
                          {tier.tier} {tier.modelLabel}
                          {tier.sourceLabel !== tier.modelLabel ? ` (${tier.sourceLabel})` : ""}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <p className="whitespace-pre-wrap">
                    {node.latestArtifactSummary ?? gt("No assistant output yet.")}
                  </p>
                  {node.remoteChildren.map((remote) => (
                    <RemoteChildLink
                      key={remote.subagentId}
                      parentRef={scopeThreadRef(threadRef.environmentId, node.threadId)}
                      remote={remote}
                    />
                  ))}
                </div>
              ) : null}
            </section>
          );
        })}
        {overview.sideChats.length > 0 ? (
          <section className="space-y-2 py-3">
            <h3 className="font-medium">{gt("Side chats")}</h3>
            {overview.sideChats.map((side) => (
              <button
                key={side.threadId}
                type="button"
                className="block text-left text-primary hover:underline"
                onClick={() => handleSelectThread(side.threadId)}
              >
                {side.title}
              </button>
            ))}
          </section>
        ) : null}
      </div>
    </div>
  );
}
