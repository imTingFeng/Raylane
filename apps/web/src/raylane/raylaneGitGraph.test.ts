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
});
