import { scopeThreadRef } from "@raylane/client-runtime/environment";
import type { EnvironmentThreadShell } from "@raylane/client-runtime/state/models";
import { useGT } from "gt-react";

import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { useRightPanelStore } from "~/rightPanelStore";
import { useSidebarLinkedIssueState } from "~/state/issues";
import { useSidebarRowSubscriptionLease } from "../Sidebar.logic";
import {
  ThreadLinkBadge,
  ThreadPullRequestBadgeControl,
  useThreadDisplayedPullRequest,
} from "../ThreadStatusIndicators";
import { ThreadDetailsIssueRows } from "../chat/ThreadDetailsIssueRows";
import { IssueGlyph, issueStatePresentation } from "../issue/issuePresentation";
import { InlineButton } from "../ui/button";

export function V2SessionLinks({
  thread,
  isFocused,
  onActivate,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly isFocused: boolean;
  readonly onActivate: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const { rowRef, leaseLiveStatus } = useSidebarRowSubscriptionLease(isFocused);
  const { badge, number, url, status } = useThreadDisplayedPullRequest(
    thread.environmentId,
    leaseLiveStatus ? thread : null,
  );
  const openPrLink = useOpenPrLink(threadRef);
  const openLinkedItems = () => {
    useRightPanelStore.getState().open(threadRef, "pull-requests");
    if (!isFocused) onActivate(thread);
  };
  const firstIssue = thread.issues?.[0];
  const issueCount = thread.issues?.length ?? 0;
  const issueState = useSidebarLinkedIssueState(
    thread.environmentId,
    leaseLiveStatus ? thread.issues : undefined,
  );
  const issueStatus = issueState === null ? null : issueStatePresentation(issueState);
  const issueLabel =
    issueCount === 1 && firstIssue
      ? issueStatus
        ? gt("Issue {key}: {title}, {state}", {
            key: firstIssue.displayKey,
            title: firstIssue.title,
            state: issueStatus.label,
          })
        : gt("Issue {key}: {title}", { key: firstIssue.displayKey, title: firstIssue.title })
      : gt("{count, plural, one {{count} linked issue} other {{count} linked issues}}", {
          count: issueCount,
        });
  const issueBadge = firstIssue ? (
    <ThreadLinkBadge
      control={
        <InlineButton
          aria-label={issueLabel}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            openLinkedItems();
          }}
        />
      }
      Icon={issueStatus?.Icon ?? IssueGlyph.issue}
      toneClassName={issueStatus?.toneClassName ?? "text-muted-foreground"}
      text={issueCount === 1 ? firstIssue.displayKey.replace(/^#/, "") : issueCount}
    >
      <ThreadDetailsIssueRows
        links={thread.issues ?? []}
        threadRef={threadRef}
        compact={false}
        mountScope="sidebar-tooltip"
        onOpen={() => {
          if (!isFocused) onActivate(thread);
        }}
      />
    </ThreadLinkBadge>
  ) : null;
  return (
    <span ref={rowRef} className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
      {number !== undefined || badge?.kind === "stack" ? (
        <ThreadPullRequestBadgeControl
          render={<InlineButton />}
          badge={badge}
          number={number}
          url={url}
          status={status}
          pullRequests={thread.pullRequests}
          onOpenList={openLinkedItems}
          onOpenPullRequest={(event, target = url) => {
            if (target && openPrLink(event, target) && !isFocused) onActivate(thread);
          }}
        />
      ) : null}
      {issueBadge}
    </span>
  );
}
