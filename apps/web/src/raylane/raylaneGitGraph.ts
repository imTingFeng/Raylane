import { notificationChildThreadId } from "@raylane/client-runtime/state/thread-execution";
import { formatSubagentDisplayTitle } from "@raylane/client-runtime/state/subagent-display";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type ThreadId,
} from "@raylane/contracts";

import type { MessagesTimelineRow } from "~/components/chat/MessagesTimeline.logic";
import type { TimelineMinimapItem } from "~/components/chat/timelineMinimapItems";
import { formatCompactModelName, resolveModelBrand, type ModelBrand } from "./modelAccent";

export type GitGraphBrand = ModelBrand | "process";

export interface GitPassLane {
  readonly lane: number;
  readonly brand: GitGraphBrand;
  readonly active: boolean;
}

export interface GitBranchNodeMarker {
  readonly kind: "fork" | "merge";
  readonly lane: number;
  readonly brand: GitGraphBrand;
  readonly branchId: string;
  readonly nodeId: string;
  readonly targetNodeId: string | null;
  readonly active: boolean;
  readonly failed: boolean;
  readonly title: string;
  readonly meta: string | null;
  readonly detail: string | null;
  readonly subagentId: string | null;
  readonly continuesBelow?: boolean | undefined;
}

export interface TimelineGitRowLayout {
  readonly showTrunkTop: boolean;
  readonly showTrunkBottom: boolean;
  readonly showUserTrunkDot: boolean;
  readonly passLanes: ReadonlyArray<GitPassLane>;
  readonly forks: ReadonlyArray<GitBranchNodeMarker>;
  readonly merges: ReadonlyArray<GitBranchNodeMarker>;
  readonly rowNodeId: string | null;
}

const MAX_BRANCH_LANES = 3;

interface OpenBranch {
  readonly key: string;
  readonly lane: number;
  readonly brand: GitGraphBrand;
  readonly active: boolean;
  readonly forkNodeId: string;
  readonly title: string;
  readonly childThreadId: ThreadId | null;
  readonly subagentId: string;
}

function visibleLanes(branches: readonly OpenBranch[]): GitPassLane[] {
  const lanes = new Map<number, GitPassLane>();
  // Extra children share the outermost lane. Draw it once and keep active work visible.
  for (const { lane, brand, active } of branches) {
    if (!lanes.get(lane)?.active) lanes.set(lane, { lane, brand, active });
  }
  return [...lanes.values()];
}

function trunkRows(passLanes: readonly GitPassLane[]) {
  const plain: TimelineGitRowLayout = {
    showTrunkTop: true,
    showTrunkBottom: true,
    showUserTrunkDot: false,
    passLanes,
    forks: [],
    merges: [],
    rowNodeId: null,
  };
  return { plain, user: { ...plain, showUserTrunkDot: true } };
}

function allocateLane(open: ReadonlyArray<OpenBranch>): number {
  const used = new Set(open.map((entry) => entry.lane));
  for (let lane = 1; lane <= MAX_BRANCH_LANES; lane += 1) {
    if (!used.has(lane)) return lane;
  }
  return MAX_BRANCH_LANES;
}

function singleLinePreview(raw: string | null | undefined, max = 160): string | null {
  const text = raw?.replace(/\s+/gu, " ").trim();
  if (!text) return null;
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;
}

/**
 * Computes a continuous, multi-row Git branch graph across every row in `MessagesTimeline`.
 * The main trunk runs uninterrupted outside the left edge of the chat column; ONLY genuine
 * subagent collaboration branches fork out at dispatch (`○`), extend across intermediate turns,
 * and merge cleanly back into the trunk at completion (`●`).
 */
export function computeTimelineGitGraph(
  rows: ReadonlyArray<MessagesTimelineRow>,
  liveSubagents: ReadonlyArray<OrchestrationV2Subagent> = [],
): ReadonlyMap<string, TimelineGitRowLayout> {
  const bySubagentId = new Map<string, OrchestrationV2Subagent>(
    liveSubagents.map((agent) => [agent.id, agent] as const),
  );
  const result = new Map<string, TimelineGitRowLayout>();

  const subagentHasMergeRow = new Set<string>();
  const subagentByChildThreadId = new Map<ThreadId, string>();
  for (const agent of liveSubagents) {
    if (agent.childThreadId !== null) {
      subagentByChildThreadId.set(agent.childThreadId, agent.id);
    }
  }

  for (const row of rows) {
    if (row.kind === "event") {
      const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
        item.type === "subagent" ? [item] : [],
      );
      for (const sub of members) {
        if (sub.childThreadId !== null) {
          subagentByChildThreadId.set(sub.childThreadId, sub.subagentId);
        }
      }
    } else if (row.kind === "work" && row.groupedEntries.length === 1) {
      const item = row.groupedEntries[0]?.projectedItem?.item;
      if (item?.type === "notification") {
        if (item.source.kind === "delegated_task" && item.source.taskIds.length > 0) {
          for (const taskId of item.source.taskIds) {
            subagentHasMergeRow.add(taskId);
          }
        } else {
          const childId = notificationChildThreadId(item.source);
          if (childId !== undefined) {
            const matchedId = subagentByChildThreadId.get(childId);
            if (matchedId) subagentHasMergeRow.add(matchedId);
          }
        }
      }
    }
  }

  let openBranches: OpenBranch[] = [];
  let trunk = trunkRows([]);

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;

    const base = row.kind === "message" && row.message.role === "user" ? trunk.user : trunk.plain;
    const layout =
      index === 0 || index === rows.length - 1
        ? { ...base, showTrunkTop: index > 0, showTrunkBottom: index < rows.length - 1 }
        : base;
    if (
      row.kind !== "event" &&
      !(
        row.kind === "work" &&
        row.groupedEntries.length === 1 &&
        row.groupedEntries[0]?.projectedItem?.item.type === "notification"
      )
    ) {
      result.set(row.id, layout);
      continue;
    }

    const forks: GitBranchNodeMarker[] = [];
    const merges: GitBranchNodeMarker[] = [];
    const mergingKeys = new Set<string>();
    const newlyOpened: OpenBranch[] = [];
    let rowNodeId: string | null = null;

    if (row.kind === "event") {
      const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
        item.type === "subagent" ? [item] : [],
      );
      for (const sub of members) {
        const live = bySubagentId.get(sub.subagentId);
        const status = live?.status ?? sub.status;
        const active = isOrchestrationV2WorkActive(status);
        const model =
          live?.executedModel ??
          live?.model ??
          live?.dispatchedTarget?.model ??
          live?.modelSelection?.model;
        const brand = resolveModelBrand({
          model,
          driver: sub.driver,
          providerInstanceId: sub.providerInstanceId,
        });
        const title = formatSubagentDisplayTitle(live?.title ?? sub.title ?? "");
        const forkNodeId = `subagent-fork:${sub.subagentId}`;
        if (rowNodeId === null) rowNodeId = forkNodeId;
        const branchKey = `subagent:${sub.subagentId}`;
        const existing = openBranches.find((entry) => entry.key === branchKey);
        const lane = existing?.lane ?? allocateLane([...openBranches, ...newlyOpened]);
        const hasMerge = subagentHasMergeRow.has(sub.subagentId);
        const continuesBelow = !existing && (active || hasMerge);

        forks.push({
          kind: "fork",
          lane,
          brand,
          branchId: sub.subagentId,
          nodeId: forkNodeId,
          targetNodeId: hasMerge ? `subagent-merge:${sub.subagentId}` : null,
          active,
          failed: status === "failed",
          title,
          meta: formatCompactModelName(model),
          detail: singleLinePreview(live?.progress ?? sub.progress ?? live?.result ?? sub.result),
          subagentId: sub.subagentId,
          continuesBelow,
        });

        // Hold lane open while running or until its downstream merge notification lands.
        if (continuesBelow) {
          newlyOpened.push({
            key: branchKey,
            lane,
            brand,
            active,
            forkNodeId,
            title,
            childThreadId: sub.childThreadId,
            subagentId: sub.subagentId,
          });
        }
      }
    } else if (row.kind === "work" && row.groupedEntries.length === 1) {
      const entry = row.groupedEntries[0];
      const item = entry?.projectedItem?.item;
      if (item?.type === "notification") {
        const childId = notificationChildThreadId(item.source);
        const targetSubagentIds: string[] =
          item.source.kind === "delegated_task" && item.source.taskIds.length > 0
            ? [...item.source.taskIds]
            : childId !== undefined
              ? [
                  openBranches.find((b) => b.childThreadId === childId)?.subagentId ??
                    subagentByChildThreadId.get(childId) ??
                    childId,
                ]
              : [];

        for (const matchedSubagentId of targetSubagentIds) {
          const branchKey = `subagent:${matchedSubagentId}`;
          const open =
            openBranches.find((b) => b.key === branchKey) ??
            (childId !== undefined
              ? openBranches.find((b) => b.childThreadId === childId)
              : undefined);
          const live = bySubagentId.get(matchedSubagentId);
          const model =
            live?.executedModel ??
            live?.model ??
            live?.dispatchedTarget?.model ??
            live?.modelSelection?.model;
          const brand: GitGraphBrand =
            open?.brand ??
            resolveModelBrand({
              model,
              driver: live?.driver,
              providerInstanceId: live?.providerInstanceId,
            });
          const mergeNodeId = `subagent-merge:${matchedSubagentId}`;
          if (rowNodeId === null) rowNodeId = mergeNodeId;
          if (open) mergingKeys.add(open.key);

          merges.push({
            kind: "merge",
            lane: open?.lane ?? 1,
            brand,
            branchId: matchedSubagentId,
            nodeId: mergeNodeId,
            targetNodeId: open?.forkNodeId ?? `subagent-fork:${matchedSubagentId}`,
            active: false,
            failed: item.outcome === "failed",
            title: open?.title ?? formatSubagentDisplayTitle(live?.title ?? entry?.label ?? ""),
            meta: formatCompactModelName(model),
            detail: singleLinePreview(live?.result ?? entry?.detail),
            subagentId: matchedSubagentId,
          });
        }
      }
    }

    if (mergingKeys.size) {
      openBranches = openBranches.filter((branch) => !mergingKeys.has(branch.key));
      trunk = trunkRows(visibleLanes(openBranches));
    }
    result.set(
      row.id,
      forks.length || merges.length
        ? { ...layout, passLanes: trunk.plain.passLanes, forks, merges, rowNodeId }
        : layout,
    );
    if (newlyOpened.length) {
      openBranches.push(...newlyOpened);
      trunk = trunkRows(visibleLanes(openBranches));
    }
  }

  return result;
}

/**
 * Integrates subagent collaboration branch ticks into the native TimelineMinimap tick list
 * while leaving conversation turn ticks distinct and untouched.
 */
export function mergeBranchTicksIntoMinimapItems(
  turnItems: ReadonlyArray<TimelineMinimapItem>,
  rows: ReadonlyArray<MessagesTimelineRow>,
  gitGraph: ReadonlyMap<string, TimelineGitRowLayout>,
): TimelineMinimapItem[] {
  const occupiedIndices = new Set(turnItems.map((item) => item.rowIndex));
  const branchItems: TimelineMinimapItem[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    if (occupiedIndices.has(index)) continue;
    const row = rows[index];
    if (!row) continue;
    const layout = gitGraph.get(row.id);
    if (!layout) continue;

    const primaryFork = layout.forks[0];
    const primaryMerge = layout.merges[0];
    const marker = primaryFork ?? primaryMerge;
    if (!marker) continue;

    const extraCount = primaryFork ? layout.forks.length - 1 : layout.merges.length - 1;
    const title = extraCount > 0 ? `${marker.title} (+${extraCount})` : marker.title;
    const detailParts = [marker.meta, marker.detail].filter((part): part is string =>
      Boolean(part && part.trim().length > 0),
    );
    const branchIds = primaryFork
      ? layout.forks.map((fork) => fork.branchId)
      : layout.merges.map((merge) => merge.branchId);

    branchItems.push({
      id: `rl-branch:${row.id}`,
      rowIndex: index,
      userText: title,
      assistantText: detailParts.length > 0 ? detailParts.join(" · ") : null,
      branchKind: marker.kind,
      branchBrand: marker.brand,
      branchLane: marker.lane,
      branchIds,
      branchActive: marker.active,
      branchFailed: primaryFork ? marker.failed : layout.merges.some((merge) => merge.failed),
      branchContinuesBelow: primaryFork ? marker.continuesBelow : undefined,
    });
  }

  if (branchItems.length === 0) return [...turnItems];
  return [...turnItems, ...branchItems].toSorted((a, b) => a.rowIndex - b.rowIndex);
}
