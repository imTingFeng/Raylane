import { WorkLogBlock } from "./WorkLog";
import { scopeThreadRef } from "@raylane/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { environmentThreadDetails } from "../../state/threads";
import {
  subagentGroupSummary,
  summarizeSubagentStatuses,
} from "@raylane/client-runtime/state/subagent-display";
import { useGT, useMessages } from "gt-react";
import { memo, use, useState } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { SubagentElapsed, V2LifecycleRow } from "./V2LifecycleRow";
import { LinkRequestCard } from "./LinkRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";
import { subagentGroupTiming } from "./TimelineV2EventRow.logic";
import { useRaylaneJumpStore } from "../../raylane/RaylaneGitBranch";

const MAX_INLINE_SUBAGENT_BRANCHES = 3;

export function V2EventTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "event" }> }) {
  const ctx = use(TimelineRowCtx);
  const { item, visibility } = row.projectedItem;
  if (item.type === "subagent" && (row.subagents?.length ?? 1) > 1) {
    return <RaylaneSubagentBurst key={row.id} row={row} />;
  }
  if (item.type === "secret_request") {
    return (
      <SecretRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "feedback_request") {
    return null;
  }
  if (item.type === "link_request") {
    return (
      <LinkRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  return (
    <V2LifecycleRow
      environmentId={ctx.activeThreadEnvironmentId}
      item={item}
      resourceSummary={row.resourceSummary}
      runs={ctx.runs}
      onOpenThread={ctx.onOpenThread}
    />
  );
}

/**
 * Renders parallel subagents directly as individual Git-branch fork rows instead of
 * wrapping them in a stacked-avatar collapse group. Caps initial burst height at 3 rows.
 */
const RaylaneSubagentBurst = memo(function RaylaneSubagentBurst({
  row,
}: {
  row: Extract<TimelineRow, { kind: "event" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const groupId = `subagent-group:${row.id}`;
  const [showAll, setShowAll] = useState(() => ctx.workGroupViewState.expandedEntries.has(groupId));
  const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
    item.type === "subagent" ? [item] : [],
  );
  const hiddenMembers = members.slice(MAX_INLINE_SUBAGENT_BRANCHES);
  const jumpTargetsHidden = useRaylaneJumpStore(
    (state) =>
      state.targetBranchId !== null &&
      hiddenMembers.some((item) => item.subagentId === state.targetBranchId),
  );
  if (jumpTargetsHidden && !showAll) {
    setShowAll(true);
  }

  const liveAgents = useAtomValue(
    environmentThreadDetails.threadAtom(
      scopeThreadRef(ctx.activeThreadEnvironmentId, row.projectedItem.item.threadId),
    ),
    (thread) => thread?.projection.subagents,
  );
  const hiddenAgents = hiddenMembers.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
    };
  });
  const hiddenSummary = hiddenAgents.length > 0 ? subagentGroupSummary(hiddenAgents, m) : null;
  const hiddenStatusText =
    hiddenAgents.length > 0
      ? summarizeSubagentStatuses(
          hiddenAgents.map(({ status }) => status),
          m,
        )
      : null;

  const visibleMembers = showAll ? members : members.slice(0, MAX_INLINE_SUBAGENT_BRANCHES);
  const toggleShowAll = () => {
    const next = !showAll;
    ctx.onToggleWorkEntry(row.id, showAll);
    if (next) ctx.workGroupViewState.expandedEntries.add(groupId);
    else ctx.workGroupViewState.expandedEntries.delete(groupId);
    setShowAll(next);
  };

  return (
    <WorkLogBlock continues={row.continuesWorkLog}>
      <div className="rl-branch-burst" data-subagent-group>
        {visibleMembers.map((item) => (
          <V2LifecycleRow
            environmentId={ctx.activeThreadEnvironmentId}
            key={item.id}
            item={item}
            runs={ctx.runs}
            onOpenThread={ctx.onOpenThread}
          />
        ))}
        {hiddenMembers.length > 0 ? (
          <button
            type="button"
            className="rl-burst-more"
            data-active={hiddenSummary?.active || undefined}
            onClick={toggleShowAll}
          >
            {showAll ? (
              <ChevronDownIcon size={12} aria-hidden />
            ) : (
              <ChevronRightIcon size={12} aria-hidden />
            )}
            <span>
              {showAll ? gt("Show less") : `${gt("Show more")} (+${hiddenMembers.length})`}
            </span>
            {!showAll && hiddenStatusText ? (
              <span className="rl-burst-meta">· {hiddenStatusText}</span>
            ) : null}
            {!showAll && hiddenAgents.length > 0 ? (
              <span className="rl-burst-time">
                <SubagentElapsed agent={subagentGroupTiming(hiddenAgents)} />
              </span>
            ) : null}
          </button>
        ) : null}
      </div>
    </WorkLogBlock>
  );
});
