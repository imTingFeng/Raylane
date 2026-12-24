import { NodeId, ThreadId } from "@raylane/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "~/components/chat/MessagesTimeline.logic";
import { computeTimelineGitGraph, mergeBranchTicksIntoMinimapItems } from "./raylaneGitGraph";

describe("computeTimelineGitGraph", () => {
  it("shares long stretches of trunk and draws each parallel lane only once", () => {
    const rows = [
      ...Array.from({ length: 6 }, (_, i) => ({
        kind: "event",
        id: "agent-" + i,
        projectedItem: {
          item: {
            type: "subagent",
            subagentId: NodeId.make("task-" + i),
            childThreadId: null,
            driver: "codex",
            status: "running",
            title: "Review",
          },
        },
      })),
      ...Array.from({ length: 10_000 }, (_, i) => ({
        id: String(i),
        kind: "message",
        message: { role: i % 2 ? "assistant" : "user" },
      })),
    ] as unknown as readonly MessagesTimelineRow[];
    const graph = computeTimelineGitGraph(rows);
    expect(graph.size).toBe(10_006);
    expect(graph.get("0")?.passLanes.map(({ lane }) => lane)).toEqual([1, 2, 3]);
    expect(graph.get("0")?.showUserTrunkDot).toBe(true);
    expect(graph.get("1")?.showUserTrunkDot).toBe(false);
    expect(new Set(Array.from(graph.values()).slice(6, -1)).size).toBe(2);
    expect(graph.get("9999")?.showTrunkBottom).toBe(false);
  });

  it("draws a continuous trunk across all rows and connects a subagent fork to its merge", () => {
    const subId = NodeId.make("sub-1");
    const childId = ThreadId.make("child-1");
    const rows = [
      {
        kind: "message",
        id: "u1",
        message: { role: "user", text: "Run task" },
      },
      {
        kind: "event",
        id: "ev-sub-1",
        projectedItem: {
          item: {
            type: "subagent",
            id: "item-sub-1",
            subagentId: subId,
            childThreadId: childId,
            driver: "codex",
            providerInstanceId: "codex",
            title: "Audit sidebar",
            status: "completed",
            progress: null,
            result: "All clean",
          },
        },
      },
      {
        kind: "message",
        id: "u2",
        message: { role: "user", text: "Keep chatting while child runs" },
      },
      {
        kind: "work",
        id: "notif-1",
        groupedEntries: [
          {
            id: "notif-1",
            label: "Audit sidebar",
            detail: "All clean",
            projectedItem: {
              item: {
                type: "notification",
                id: "notif-item-1",
                outcome: "completed",
                source: {
                  kind: "delegated_task",
                  childThreadId: childId,
                  taskIds: [subId],
                },
              },
            },
          },
        ],
      },
      {
        kind: "message",
        id: "a2",
        message: { role: "assistant", text: "Done." },
      },
    ] as unknown as ReadonlyArray<MessagesTimelineRow>;

    const graph = computeTimelineGitGraph(rows);

    expect(graph.get("u1")).toMatchObject({
      showTrunkTop: false,
      showTrunkBottom: true,
      showUserTrunkDot: true,
      passLanes: [],
    });

    // Fork row opens lane 1 with target pointing straight down to the merge row
    expect(graph.get("ev-sub-1")?.forks).toEqual([
      expect.objectContaining({
        kind: "fork",
        lane: 1,
        brand: "gpt",
        nodeId: "subagent-fork:sub-1",
        targetNodeId: "subagent-merge:sub-1",
      }),
    ]);

    // Intermediate user message passes lane 1 straight through without breaks
    expect(graph.get("u2")?.passLanes).toEqual([{ lane: 1, brand: "gpt", active: false }]);

    // Merge row curves lane 1 back to trunk and points back up to fork
    expect(graph.get("notif-1")?.merges).toEqual([
      expect.objectContaining({
        kind: "merge",
        lane: 1,
        brand: "gpt",
        nodeId: "subagent-merge:sub-1",
        targetNodeId: "subagent-fork:sub-1",
      }),
    ]);

    // After merge, lane 1 is freed and main trunk continues cleanly to the end
    expect(graph.get("a2")).toMatchObject({
      showTrunkTop: true,
      showTrunkBottom: false,
      passLanes: [],
    });

    const mergedTicks = mergeBranchTicksIntoMinimapItems(
      [
        { id: "turn-0", rowIndex: 0, userText: "Run task", assistantText: null },
        { id: "turn-1", rowIndex: 2, userText: "Keep chatting", assistantText: null },
      ],
      rows,
      graph,
    );
    expect(
      mergedTicks.map((item) => ({ idx: item.rowIndex, branchKind: item.branchKind })),
    ).toEqual([
      { idx: 0, branchKind: undefined },
      { idx: 1, branchKind: "fork" },
      { idx: 2, branchKind: undefined },
      { idx: 3, branchKind: "merge" },
    ]);
  });

  it("ignores synchronous command_execution rows so shell tool calls do not create branch loops", () => {
    const rows = [
      {
        kind: "work",
        id: "cmd-row-1",
        groupedEntries: [
          {
            id: "cmd-row-1",
            label: "Ran command",
            projectedItem: {
              item: {
                type: "command_execution",
                id: "cmd-1",
                title: "Ran command",
                input: "vp run knip:check:files",
                status: "completed",
              },
            },
          },
        ],
      },
      {
        kind: "message",
        id: "a1",
        message: { role: "assistant", text: "Checks finished" },
      },
    ] as unknown as ReadonlyArray<MessagesTimelineRow>;

    const graph = computeTimelineGitGraph(rows);
    expect(graph.get("cmd-row-1")?.forks).toEqual([]);
    expect(graph.get("cmd-row-1")?.merges).toEqual([]);
    expect(graph.get("a1")?.passLanes).toEqual([]);
  });

  it("connects batch delegated_task wake notifications without childThreadId to every forked subagent", () => {
    const sub1 = NodeId.make("sub-batch-1");
    const sub2 = NodeId.make("sub-batch-2");
    const rows = [
      {
        kind: "event",
        id: "ev-1",
        projectedItem: {
          item: {
            type: "subagent",
            id: "i1",
            subagentId: sub1,
            childThreadId: ThreadId.make("c1"),
            driver: "antigravity",
            providerInstanceId: "gemini",
            title: "L1 A",
            status: "completed",
            progress: null,
            result: "A done",
          },
        },
      },
      {
        kind: "event",
        id: "ev-2",
        projectedItem: {
          item: {
            type: "subagent",
            id: "i2",
            subagentId: sub2,
            childThreadId: ThreadId.make("c2"),
            driver: "antigravity",
            providerInstanceId: "gemini",
            title: "L1 B",
            status: "completed",
            progress: null,
            result: "B done",
          },
        },
      },
      {
        kind: "work",
        id: "batch-notif",
        groupedEntries: [
          {
            id: "batch-notif",
            label: "2 tasks completed",
            detail: "A done; B done",
            projectedItem: {
              item: {
                type: "notification",
                id: "n-batch",
                outcome: "completed",
                source: {
                  kind: "delegated_task",
                  taskIds: [sub1, sub2],
                },
              },
            },
          },
        ],
      },
    ] as unknown as ReadonlyArray<MessagesTimelineRow>;

    const graph = computeTimelineGitGraph(rows);
    expect(graph.get("ev-1")?.forks[0]).toMatchObject({
      lane: 1,
      continuesBelow: true,
      targetNodeId: "subagent-merge:sub-batch-1",
    });
    expect(graph.get("ev-2")?.passLanes).toEqual([{ lane: 1, brand: "gemini", active: false }]);
    expect(graph.get("ev-2")?.forks[0]).toMatchObject({
      lane: 2,
      continuesBelow: true,
      targetNodeId: "subagent-merge:sub-batch-2",
    });
    expect(graph.get("batch-notif")?.merges.map((m) => m.lane)).toEqual([1, 2]);
  });
});
