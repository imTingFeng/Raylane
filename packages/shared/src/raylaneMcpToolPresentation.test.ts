import { describe, expect, it } from "vite-plus/test";

import {
  RAYLANE_MCP_TOOL_NAMES,
  resolveRaylaneMcpSummaryAction,
  resolveRaylaneMcpToolDefinition,
  resolveRaylaneMcpToolPresentation,
} from "./raylaneMcpToolPresentation.ts";

describe("resolveRaylaneMcpToolPresentation", () => {
  it("recognizes every Raylane tool across provider prefixes and completion suffixes", () => {
    for (const tool of RAYLANE_MCP_TOOL_NAMES) {
      const presentation = resolveRaylaneMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__raylane__",
        "Raylane.",
        "raylane.",
        "raylane-direct.",
        "mcp__raylane_direct__",
        "raylane/",
        "raylane:",
        "mcp_raylane_",
        "Raylane ",
        "raylane · ",
      ]) {
        expect(resolveRaylaneMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveRaylaneMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });

  it("matches OpenCode 2's per-thread server names, whose thread ids hold underscores", () => {
    expect(
      resolveRaylaneMcpToolPresentation("raylane-thread_opencode2-adapter_delegate_task")
        ?.displayName,
    ).toBe("Delegate a child task");
    expect(
      resolveRaylaneMcpToolPresentation("raylane-thread_opencode2-adapter_not_a_tool"),
    ).toBeNull();
  });
});

describe("resolveRaylaneMcpToolDefinition", () => {
  it("labels an action tool call as the action it ran", () => {
    expect(
      resolveRaylaneMcpToolDefinition("mcp__raylane__preview_act", { action: "type" })?.labels,
    ).toEqual(resolveRaylaneMcpToolDefinition("preview_type")?.labels);
    expect(
      resolveRaylaneMcpToolDefinition("raylane_thread_transfer", { action: "fork" })?.displayName,
    ).toBe(resolveRaylaneMcpToolDefinition("raylane_thread_fork")?.displayName);
    expect(
      resolveRaylaneMcpToolDefinition("raylane_task_list", { action: "add" })?.displayName,
    ).toBe(resolveRaylaneMcpToolDefinition("raylane_task_list_add")?.displayName);
    expect(
      resolveRaylaneMcpToolDefinition("raylane_task_list", { action: "read" })?.labels,
    ).toEqual(resolveRaylaneMcpToolDefinition("raylane_task_list_read")?.labels);
    expect(resolveRaylaneMcpToolDefinition("preview_act", { action: "unknown" })?.labels[2]).toBe(
      "Used",
    );
    expect(resolveRaylaneMcpToolDefinition("raylane_thread_configure", {})?.displayName).toBe(
      "Read thread configuration",
    );
    expect(
      resolveRaylaneMcpToolDefinition("raylane_thread_configure", {
        coordinator: { enabled: true },
      })?.displayName,
    ).toBe("Update thread configuration");
    expect(
      resolveRaylaneMcpToolDefinition("raylane_thread_configure", {
        modelSelection: { model: "gpt-5" },
      })?.displayName,
    ).toBe("Update thread configuration");
  });
});

describe("resolveRaylaneMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveRaylaneMcpSummaryAction("mcp__raylane__raylane_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveRaylaneMcpSummaryAction("raylane_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveRaylaneMcpSummaryAction("raylane_task_list", { action: "read" })).toBe(
      "task-list-read",
    );
    expect(resolveRaylaneMcpSummaryAction("raylane_task_list", { action: "add" })).toBe(
      "task-list-update",
    );
    expect(resolveRaylaneMcpSummaryAction("raylane_task_list", { action: "update" })).toBe(
      "task-list-update",
    );
    expect(resolveRaylaneMcpSummaryAction("raylane_task_list", { action: "clear" })).toBe(
      "task-list-update",
    );
    expect(resolveRaylaneMcpSummaryAction("raylane_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveRaylaneMcpSummaryAction("raylane_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(
      resolveRaylaneMcpSummaryAction("raylane_thread_configure", {
        coordinator: { enabled: true },
      }),
    ).toBe("thread-configure");
    expect(
      resolveRaylaneMcpSummaryAction("raylane_thread_configure", {
        modelSelection: { model: "gpt-5" },
      }),
    ).toBe("thread-configure");
    expect(resolveRaylaneMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveRaylaneMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
