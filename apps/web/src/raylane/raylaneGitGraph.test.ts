import { NodeId, ThreadId } from "@cobyte/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "~/components/chat/MessagesTimeline.logic";
import { computeTimelineGitGraph, mergeBranchTicksIntoMinimapItems } from "./raylaneGitGraph";

describe("computeTimelineGitGraph", () => {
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
  });

  it("links async background command launch and completion notifications bidirectionally", () => {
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
                status: "running",
              },
            },
          },
        ],
      },
      {
        kind: "message",
        id: "mid-msg",
        message: { role: "assistant", text: "Waiting on background check" },
      },
      {
        kind: "work",
        id: "cmd-done-1",
        groupedEntries: [
          {
            id: "cmd-done-1",
            label: "Command finished",
            detail: "Exit code 0",
            projectedItem: {
              item: {
                type: "notification",
                id: "notif-cmd-1",
                outcome: "completed",
                source: { kind: "command" },
              },
            },
          },
        ],
      },
    ] as unknown as ReadonlyArray<MessagesTimelineRow>;

    const graph = computeTimelineGitGraph(rows);
    expect(graph.get("cmd-row-1")?.forks[0]).toMatchObject({
      brand: "process",
      nodeId: "cmd-fork:cmd-1",
      targetNodeId: "cmd-merge:notif-cmd-1",
      continuesBelow: true,
    });
    expect(graph.get("mid-msg")?.passLanes).toEqual([{ lane: 1, brand: "process", active: true }]);
    expect(graph.get("cmd-done-1")?.merges[0]).toMatchObject({
      brand: "process",
      nodeId: "cmd-merge:notif-cmd-1",
      targetNodeId: "cmd-fork:cmd-1",
    });

    const mergedTicks = mergeBranchTicksIntoMinimapItems(
      [{ id: "turn-0", rowIndex: 1, userText: "Mid turn", assistantText: null }],
      rows,
      graph,
    );
    expect(
      mergedTicks.map((item) => ({ idx: item.rowIndex, branchKind: item.branchKind })),
    ).toEqual([
      { idx: 0, branchKind: "fork" },
      { idx: 1, branchKind: undefined },
      { idx: 2, branchKind: "merge" },
    ]);
  });
});
