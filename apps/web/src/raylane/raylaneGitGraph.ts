import { notificationChildThreadId } from "@cobyte/client-runtime/state/thread-execution";
import { formatSubagentDisplayTitle } from "@cobyte/client-runtime/state/subagent-display";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type ThreadId,
} from "@cobyte/contracts";
import * as DateTime from "effect/DateTime";

import type { MessagesTimelineRow } from "~/components/chat/MessagesTimeline.logic";
import type { TimelineMinimapItem } from "~/components/chat/timelineMinimapItems";
import { resolveCommandPresentation } from "./commandIntent";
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
const NOTABLE_CMD_MS = 5_000;

interface OpenBranch {
  readonly key: string;
  readonly kind: "subagent" | "command";
  readonly lane: number;
  readonly brand: GitGraphBrand;
  readonly active: boolean;
  readonly forkNodeId: string;
  readonly title: string;
  readonly childThreadId: ThreadId | null;
  readonly subagentId: string | null;
  readonly rowIndex: number;
}

function allocateLane(open: ReadonlyArray<OpenBranch>): number {
  const used = new Set(open.map((entry) => entry.lane));
  for (let lane = 1; lane <= MAX_BRANCH_LANES; lane += 1) {
    if (!used.has(lane)) return lane;
  }
  return MAX_BRANCH_LANES;
}

function isCommandNotification(sourceKind: string): boolean {
  return sourceKind === "command" || sourceKind === "background_task";
}

function singleLinePreview(raw: string | null | undefined, max = 160): string | null {
  const text = raw?.replace(/\s+/gu, " ").trim();
  if (!text) return null;
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;
}

/**
 * Computes a continuous, multi-row Git branch graph across every row in `MessagesTimeline`.
 * The main trunk runs uninterrupted from top to bottom; subagent and async background process
 * branches fork out at launch (`○`), pass cleanly alongside intermediate messages, and curve
 * back into the trunk at completion/return (`●`) with bidirectional jump anchors.
 */
export function computeTimelineGitGraph(
  rows: ReadonlyArray<MessagesTimelineRow>,
  liveSubagents: ReadonlyArray<OrchestrationV2Subagent> = [],
): ReadonlyMap<string, TimelineGitRowLayout> {
  const bySubagentId = new Map<string, OrchestrationV2Subagent>(
    liveSubagents.map((agent) => [agent.id, agent] as const),
  );
  const result = new Map<string, TimelineGitRowLayout>();

  // Pre-scan which subagents and commands actually have a downstream completion/merge row
  // so fork nodes know their exact merge target ahead of time.
  const subagentHasMergeRow = new Set<string>();
  const subagentByChildThreadId = new Map<ThreadId, string>();
  for (const agent of liveSubagents) {
    if (agent.childThreadId !== null) {
      subagentByChildThreadId.set(agent.childThreadId, agent.id);
    }
  }
  const commandMergeNodeByIndex = new Map<number, string>();
  const pendingCommandLaunchIndices: number[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;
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
        const childId = notificationChildThreadId(item.source);
        if (childId !== undefined) {
          const matchedId =
            item.source.kind === "delegated_task" && item.source.taskIds?.[0]
              ? item.source.taskIds[0]
              : subagentByChildThreadId.get(childId);
          if (matchedId) subagentHasMergeRow.add(matchedId);
        } else if (isCommandNotification(item.source.kind)) {
          const launchIdx = pendingCommandLaunchIndices.shift();
          if (launchIdx !== undefined) {
            commandMergeNodeByIndex.set(launchIdx, `cmd-merge:${item.id}`);
          }
        }
      } else if (item?.type === "command_execution") {
        const isRunning = item.status === "running" || item.status === "pending";
        const durationMs =
          item.startedAt && item.completedAt
            ? DateTime.toEpochMillis(item.completedAt) - DateTime.toEpochMillis(item.startedAt)
            : 0;
        if (isRunning || durationMs >= NOTABLE_CMD_MS) {
          pendingCommandLaunchIndices.push(index);
        }
      }
    }
  }

  let openBranches: OpenBranch[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;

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
            kind: "subagent",
            lane,
            brand,
            active,
            forkNodeId,
            title,
            childThreadId: sub.childThreadId,
            subagentId: sub.subagentId,
            rowIndex: index,
          });
        }
      }
    } else if (row.kind === "work" && row.groupedEntries.length === 1) {
      const entry = row.groupedEntries[0];
      const item = entry?.projectedItem?.item;
      if (item?.type === "notification") {
        const childId = notificationChildThreadId(item.source);
        if (childId !== undefined) {
          const matchedSubagentId =
            item.source.kind === "delegated_task" && item.source.taskIds?.[0]
              ? item.source.taskIds[0]
              : (openBranches.find((b) => b.kind === "subagent" && b.childThreadId === childId)
                  ?.subagentId ?? subagentByChildThreadId.get(childId));
          const branchKey = matchedSubagentId ? `subagent:${matchedSubagentId}` : null;
          const open = branchKey
            ? openBranches.find((b) => b.key === branchKey)
            : openBranches.find((b) => b.kind === "subagent" && b.childThreadId === childId);
          const live = matchedSubagentId ? bySubagentId.get(matchedSubagentId) : undefined;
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
          const branchId = matchedSubagentId ?? childId;
          const mergeNodeId = `subagent-merge:${branchId}`;
          rowNodeId = mergeNodeId;
          if (open) mergingKeys.add(open.key);

          merges.push({
            kind: "merge",
            lane: open?.lane ?? 1,
            brand,
            branchId,
            nodeId: mergeNodeId,
            targetNodeId: open?.forkNodeId ?? `subagent-fork:${branchId}`,
            active: false,
            failed: item.outcome === "failed",
            title: open?.title ?? formatSubagentDisplayTitle(live?.title ?? entry?.label ?? ""),
            meta: formatCompactModelName(model),
            detail: singleLinePreview(live?.result ?? entry?.detail),
            subagentId: matchedSubagentId ?? null,
          });
        } else if (isCommandNotification(item.source.kind)) {
          const openCmd = openBranches.find((b) => b.kind === "command");
          const mergeNodeId = `cmd-merge:${item.id}`;
          rowNodeId = mergeNodeId;
          if (openCmd) mergingKeys.add(openCmd.key);
          merges.push({
            kind: "merge",
            lane: openCmd?.lane ?? 1,
            brand: "process",
            branchId: item.id,
            nodeId: mergeNodeId,
            targetNodeId: openCmd?.forkNodeId ?? null,
            active: false,
            failed: item.outcome === "failed",
            title: openCmd?.title ?? entry?.label ?? "",
            meta: null,
            detail: singleLinePreview(entry?.detail),
            subagentId: null,
          });
        }
      } else if (item?.type === "command_execution") {
        const isRunning = item.status === "running" || item.status === "pending";
        const durationMs =
          item.startedAt && item.completedAt
            ? DateTime.toEpochMillis(item.completedAt) - DateTime.toEpochMillis(item.startedAt)
            : 0;
        const mergeTargetId = commandMergeNodeByIndex.get(index) ?? null;
        if (isRunning || durationMs >= NOTABLE_CMD_MS || mergeTargetId !== null) {
          const presentation = resolveCommandPresentation({
            title: item.title,
            command: item.input,
          });
          const title = presentation.customIntent ?? presentation.preview;
          const forkNodeId = `cmd-fork:${item.id}`;
          rowNodeId = forkNodeId;
          const lane = allocateLane([...openBranches, ...newlyOpened]);
          const continuesBelow = isRunning || mergeTargetId !== null;
          forks.push({
            kind: "fork",
            lane,
            brand: "process",
            branchId: item.id,
            nodeId: forkNodeId,
            targetNodeId: mergeTargetId,
            active: isRunning,
            failed: item.status === "failed",
            title,
            meta: presentation.preview !== title ? presentation.preview : null,
            detail: singleLinePreview(item.output),
            subagentId: null,
            continuesBelow,
          });

          // Keep the blue process lane open while running OR until its async merge row arrives.
          if (continuesBelow) {
            newlyOpened.push({
              key: `cmd:${item.id}`,
              kind: "command",
              lane,
              brand: "process",
              active: isRunning,
              forkNodeId,
              title,
              childThreadId: null,
              subagentId: null,
              rowIndex: index,
            });
          }
        }
      }
    }

    const passLanes: GitPassLane[] = openBranches
      .filter((branch) => !mergingKeys.has(branch.key))
      .map((branch) => ({
        lane: branch.lane,
        brand: branch.brand,
        active: branch.active,
      }));

    result.set(row.id, {
      showTrunkTop: index > 0,
      showTrunkBottom: index < rows.length - 1,
      showUserTrunkDot: row.kind === "message" && row.message.role === "user",
      passLanes,
      forks,
      merges,
      rowNodeId,
    });

    openBranches = [
      ...openBranches.filter((branch) => !mergingKeys.has(branch.key)),
      ...newlyOpened,
    ];
  }

  return result;
}

/**
 * Integrates subagent and active/async background command branch ticks into the native
 * TimelineMinimap tick list while leaving conversation turn ticks distinct and untouched.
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

    // Include subagent forks/merges and active/cross-turn async commands; skip short settled shells.
    const primaryFork = layout.forks.find(
      (marker) => marker.brand !== "process" || marker.active || marker.targetNodeId !== null,
    );
    const primaryMerge = layout.merges[0];
    const marker = primaryFork ?? primaryMerge;
    if (!marker) continue;

    const extraCount = primaryFork
      ? layout.forks.filter((f) => f.brand !== "process" || f.active || f.targetNodeId !== null)
          .length - 1
      : layout.merges.length - 1;
    const title = extraCount > 0 ? `${marker.title} (+${extraCount})` : marker.title;
    const detailParts = [marker.meta, marker.detail].filter((part): part is string =>
      Boolean(part && part.trim().length > 0),
    );

    branchItems.push({
      id: `rl-branch:${row.id}`,
      rowIndex: index,
      userText: title,
      assistantText: detailParts.length > 0 ? detailParts.join(" · ") : null,
      branchKind: marker.kind,
      branchBrand: marker.brand,
      branchActive: marker.active,
      branchFailed: marker.failed,
    });
  }

  if (branchItems.length === 0) return [...turnItems];
  return [...turnItems, ...branchItems].toSorted((a, b) => a.rowIndex - b.rowIndex);
}
