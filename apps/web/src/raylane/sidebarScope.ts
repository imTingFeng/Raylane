import type { EnvironmentThreadShell } from "@raylane/client-runtime/state/models";
import {
  resolveThreadActivityTimestamp,
  toSortableTimestamp,
} from "@raylane/client-runtime/state/thread-sort";
import { resolveSidebarThreadStatus } from "~/components/Sidebar.logic";

export const timeRanges = ["5m", "15m", "1h", "4h", "today", "week", "all"] as const;
export type TimeRange = (typeof timeRanges)[number];

export function selectedCutoff(range: TimeRange, now: number): number | null {
  if (range === "all") return null;
  if (range === "today" || range === "week") {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    if (range === "week") date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return date.getTime();
  }
  return now - { "5m": 5, "15m": 15, "1h": 60, "4h": 240 }[range] * 60_000;
}

export function activityTime(thread: EnvironmentThreadShell) {
  return toSortableTimestamp(resolveThreadActivityTimestamp(thread) ?? thread.createdAt);
}

export function activityGroup(thread: EnvironmentThreadShell) {
  const status = resolveSidebarThreadStatus(thread);
  if (
    status === "approval" ||
    status === "input" ||
    status === "limited" ||
    status === "failed" ||
    thread.hasActionableProposedPlan
  )
    return "pending";
  // An idle provider shares "waiting" with a live child wait.
  if (
    status === "preparing" ||
    status === "working" ||
    (status === "waiting" && thread.runtime?.status !== "idle") ||
    thread.pendingBackgroundTasks.length > 0
  )
    return "running";
  return null;
}

export function keepDuringFilter(
  thread: EnvironmentThreadShell,
  cutoff: number | null,
  group = activityGroup(thread),
) {
  if (cutoff === null || thread.pinnedAt != null || group !== null) return true;
  const time = activityTime(thread);
  return time === null || time >= cutoff;
}
