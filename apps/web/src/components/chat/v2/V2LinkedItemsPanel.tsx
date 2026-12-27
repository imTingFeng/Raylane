import { scopedThreadKey } from "@raylane/client-runtime/environment";
import { visibleThreadPullRequests } from "@raylane/client-runtime/thread-pull-requests";
import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  type PullRequestRef,
  type ScopedThreadRef,
} from "@raylane/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import { lazy, Suspense } from "react";

import type { ShortcutMatchContext } from "~/keybindings";
import { linkedThreadTitle } from "~/linkedThreadSurface";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import {
  type LinkedItemsSurface,
  type LinkedPanelSurface,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useQuietThreadShell, useServerConfigs } from "~/state/entities";
import { RightPanelSheet } from "../../RightPanelSheet";
import { ThreadPullRequestsMiniList } from "../../ThreadStatusIndicators";
import { PullRequestDetailGhost } from "../../pullRequest/PullRequestGhosts";
import { PullRequestsUnavailableState } from "../../pullRequest/PullRequestsUnavailableState";
import { pullRequestPanelContext } from "../../pullRequest/pullRequestDetail.logic";
import { ThreadDetailsIssueRows } from "../ThreadDetailsIssueRows";
import { Spinner } from "../../ui/spinner";

const LinkedThread = lazy(() =>
  import("../LinkedThreadPane").then((m) => ({ default: m.LinkedThread })),
);
const FamilyCollaborationOverviewPanel = lazy(() =>
  import("../FamilyCollaborationOverviewPanel").then((m) => ({
    default: m.FamilyCollaborationOverviewPanel,
  })),
);
const IssueDetailPanel = lazy(() =>
  import("../../issue/IssueDetailPanel").then((m) => ({ default: m.IssueDetailPanel })),
);
const PullRequestDetailPanel = lazy(() =>
  import("../../pullRequest/PullRequestDetailPanel").then((m) => ({
    default: m.PullRequestDetailPanel,
  })),
);

interface V2LinkedItemsPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly surface: LinkedItemsSurface;
  readonly getShortcutContext: () => ShortcutMatchContext;
  readonly animationDurationMs: number;
}

export function V2LinkedItemsPanel(
  props: Omit<V2LinkedItemsPanelProps, "surface"> & {
    readonly surface: LinkedPanelSurface;
  },
) {
  const gt = useGT();
  const { surface, threadRef } = props;
  if (surface.kind !== "collaboration" && surface.kind !== "linked-thread")
    return <LinkedIssuesAndPullRequests {...props} surface={surface} />;
  const title =
    surface.kind === "linked-thread"
      ? linkedThreadTitle(surface, gt("Thread on {label}", { label: surface.label }))
      : gt("Multi-agent tree overview");
  return (
    <aside
      data-v2-panel-kind={surface.kind}
      aria-label={title}
      className="absolute inset-y-0 end-0 z-30 flex min-h-0 w-full max-w-md flex-col border-s bg-background shadow-sm lg:static lg:w-[min(42vw,28rem)] lg:shadow-none"
    >
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h2>
        <button
          type="button"
          className="v2-header-ghost"
          aria-label={gt("Close")}
          onClick={() => useRightPanelStore.getState().close(threadRef)}
        >
          <XIcon size={15} aria-hidden />
        </button>
      </header>
      <Suspense fallback={<Spinner size="sm" />}>
        {surface.kind === "linked-thread" ? (
          <div className="min-h-0 flex-1">
            <LinkedThread key={surface.id} panelRef={threadRef} surface={surface} visible />
          </div>
        ) : (
          <FamilyCollaborationOverviewPanel
            key={scopedThreadKey(threadRef)}
            threadRef={threadRef}
          />
        )}
      </Suspense>
    </aside>
  );
}

function LinkedIssuesAndPullRequests({
  threadRef,
  surface,
  getShortcutContext,
  animationDurationMs,
}: V2LinkedItemsPanelProps) {
  const gt = useGT();
  const thread = useQuietThreadShell(threadRef);
  const openLink = useOpenPrLink(threadRef);
  const remoteId = surface.kind === "pull-requests" ? undefined : surface.environmentId;
  const environmentId =
    remoteId === undefined ? threadRef.environmentId : EnvironmentId.make(remoteId);
  const config = useServerConfigs().get(environmentId);
  const pullRequests = visibleThreadPullRequests(thread?.pullRequests ?? []);
  const issues = thread?.issues ?? [];
  const hasLinks = issues.length > 0 || pullRequests.length > 0;
  const onClose = () => useRightPanelStore.getState().close(threadRef);
  const onBack = () => useRightPanelStore.getState().open(threadRef, "pull-requests");
  const target = remoteId === undefined ? {} : { environmentId: remoteId };
  const onSelectPullRequest = ({ host, ...reference }: PullRequestRef) =>
    useRightPanelStore.getState().openPullRequest(threadRef, {
      ...target,
      ...reference,
      ...(host ? { host } : {}),
    });

  function content() {
    if (!config || !thread) return <PullRequestDetailGhost />;
    if (surface.kind === "issue") {
      if (!config.environment.capabilities.issues) {
        return (
          <PullRequestsUnavailableState
            title={gt("Issues unavailable")}
            error={gt("Update this environment's Raylane server to browse issues.")}
          />
        );
      }
      return (
        <IssueDetailPanel
          key={surface.id}
          environmentId={environmentId}
          threadRef={threadRef}
          reference={{
            projectId: ProjectId.make(surface.projectId),
            tracker: IssueTrackerKind.make(surface.tracker),
            ...(surface.host ? { host: surface.host } : {}),
            scope: surface.scope,
            key: surface.key,
          }}
          onSelectPullRequest={onSelectPullRequest}
          onSelectIssue={({ host, ...reference }) =>
            useRightPanelStore.getState().openIssue(threadRef, {
              ...target,
              ...reference,
              ...(host ? { host } : {}),
            })
          }
        />
      );
    }
    if (surface.kind === "pull-request") {
      return (
        <PullRequestDetailPanel
          key={surface.id}
          getShortcutContext={getShortcutContext}
          shortcutsEnabled
          environmentId={environmentId}
          threadRef={threadRef}
          onSelectPullRequest={onSelectPullRequest}
          reference={{
            projectId: ProjectId.make(surface.projectId),
            ...(surface.host ? { host: surface.host } : {}),
            repository: surface.repository,
            number: surface.number,
          }}
          initialTab={surface.detailTab ?? "summary"}
          revealUrl={surface.revealUrl}
          onRevealSettled={(url) =>
            useRightPanelStore.getState().settlePullRequestReveal(threadRef, surface.id, url)
          }
          onTabChange={(tab) =>
            useRightPanelStore.getState().setPullRequestDetailTab(threadRef, surface.id, tab)
          }
          context={pullRequestPanelContext(thread, surface)}
          composerDraftTarget={threadRef}
        />
      );
    }
    return (
      <div className="flex min-h-0 flex-col gap-4 overflow-auto p-3">
        {issues.length > 0 ? (
          <section aria-label={gt("Linked issues")} className="flex flex-col gap-1">
            <h3 className="px-2 text-xs font-medium text-muted-foreground">
              {gt("Linked issues")}
            </h3>
            <ThreadDetailsIssueRows
              links={issues}
              threadRef={threadRef}
              compact={false}
              mountScope="linked-items"
            />
          </section>
        ) : null}
        {pullRequests.length > 0 ? (
          <section aria-label={gt("Pull requests")} className="flex flex-col gap-1">
            <h3 className="px-2 text-xs font-medium text-muted-foreground">
              <T>Pull requests</T>
            </h3>
            <ThreadPullRequestsMiniList pullRequests={pullRequests} onOpenPullRequest={openLink} />
          </section>
        ) : null}
        {!hasLinks ? (
          <p className="text-sm text-muted-foreground">
            <T>No linked items</T>
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <RightPanelSheet open animationDurationMs={animationDurationMs} onClose={onClose}>
      <div data-v2-panel-kind="linked-items" className="flex h-full min-h-0 flex-col">
        <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          {surface.kind !== "pull-requests" && hasLinks ? (
            <button
              type="button"
              className="v2-header-ghost"
              aria-label={gt("Back")}
              onClick={onBack}
            >
              <ArrowLeftIcon size={15} aria-hidden />
            </button>
          ) : null}
          <h2 className="flex-1 text-sm font-medium">{gt("Linked items")}</h2>
          <button
            type="button"
            className="v2-header-ghost"
            aria-label={gt("Close")}
            onClick={onClose}
          >
            <XIcon size={15} aria-hidden />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<PullRequestDetailGhost />}>{content()}</Suspense>
        </div>
      </div>
    </RightPanelSheet>
  );
}
