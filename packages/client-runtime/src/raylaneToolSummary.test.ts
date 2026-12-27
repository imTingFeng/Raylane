import { describe, expect, it } from "vite-plus/test";

import {
  extractAnsweredPendingQuestion,
  summarizeRaylaneToolCalls,
  type RaylaneToolSummaryCall,
} from "./raylaneToolSummary.ts";

function completed(input: unknown, output?: unknown): RaylaneToolSummaryCall {
  return { input, output, outcome: "completed" };
}

describe("summarizeRaylaneToolCalls", () => {
  it("reads provider result envelopes without treating JSON in the message as result data", () => {
    const result = { messageId: "message-1", threadId: "actual-thread" };
    const json = JSON.stringify(result);
    const outputs = [
      result,
      { structuredContent: result },
      [{ type: "text", text: json }],
      { content: [{ text: { text: json } }], isError: false },
      json,
    ];
    const calls = outputs.map((output) =>
      completed(
        {
          toolName: "raylane_thread_send",
          args: { threadId: "input-thread", message: '{"threadId":"fake"}' },
        },
        output,
      ),
    );
    expect(summarizeRaylaneToolCalls("thread-send", calls).label).toBe(
      "Sent 1 message to 1 thread",
    );
    expect(
      summarizeRaylaneToolCalls("thread-send", [
        completed({ toolName: "raylane_thread_send", args: { threadId: "input-thread" } }),
        completed({ threadId: "input-thread" }),
      ]).label,
    ).toBe("Sent 2 messages to 1 thread");
  });

  it("counts the pull requests batch link and unlink calls changed", () => {
    const urls = ["https://github.com/o/r/pull/1", "https://github.com/o/r/pull/1", "not-a-pr"];
    const links = completed({ urls }, { linkedCount: 1 });
    expect(summarizeRaylaneToolCalls("link-pr", [links, completed({ number: 3 })]).label).toBe(
      "Linked 2 pull requests",
    );
    expect(summarizeRaylaneToolCalls("link-pr", [completed({ urls }, {})]).label).toBe(
      "Linked pull requests",
    );
    const batch = completed({ states: ["merged"] }, { unlinkedCount: 2 });
    expect(summarizeRaylaneToolCalls("unlink-pr", [batch, completed({ number: 3 })]).label).toBe(
      "Unlinked 3 pull requests",
    );
    const uncounted = completed({ states: ["merged"] }, { isError: false });
    expect(summarizeRaylaneToolCalls("unlink-pr", [uncounted]).label).toBe(
      "Unlinked pull requests",
    );
  });

  it("tells opened and merged pull requests from found ones and auto-merges", () => {
    const create = (created: boolean) => completed({ title: "t" }, { number: 1, created });
    expect(summarizeRaylaneToolCalls("create-pr", [create(true)]).label).toBe(
      "Opened 1 pull request",
    );
    expect(summarizeRaylaneToolCalls("create-pr", [create(false)]).label).toBe(
      "Found 1 open pull request",
    );
    expect(summarizeRaylaneToolCalls("create-pr", [create(true), create(false)]).label).toBe(
      "Opened 1 pull request, found 1 open",
    );
    const merge = (auto: boolean, state: string) => completed({ auto }, { number: 1, state });
    expect(summarizeRaylaneToolCalls("merge-pr", [merge(false, "merged")]).label).toBe(
      "Merged 1 pull request",
    );
    expect(summarizeRaylaneToolCalls("merge-pr", [merge(false, "open")]).label).toBe(
      "Queued 1 pull request to merge",
    );
    expect(summarizeRaylaneToolCalls("merge-pr", [merge(true, "open")]).label).toBe(
      "Queued 1 pull request to merge",
    );
    expect(
      summarizeRaylaneToolCalls("merge-pr", [merge(true, "merged"), merge(true, "open")]).label,
    ).toBe("Merged 1 pull request, queued 1");
    expect(
      summarizeRaylaneToolCalls("review-pr", [completed({ verdict: "approve" }, {})]).label,
    ).toBe("Reviewed 1 pull request");
  });

  it("counts the checks a CI rerun restarted, and the ones the host refused", () => {
    const rerun = (...outcomes: boolean[]) =>
      completed(
        {},
        { checks: outcomes.map((outcome, index) => ({ name: `c${index}`, rerun: outcome })) },
      );
    expect(summarizeRaylaneToolCalls("ci-rerun", [rerun(true, true)])).toEqual({
      label: "Re-ran 2 checks",
      failedCount: 0,
    });
    expect(summarizeRaylaneToolCalls("ci-rerun", [rerun(true, false)])).toEqual({
      label: "Re-ran 1 check, 1 refused",
      failedCount: 1,
    });
    expect(summarizeRaylaneToolCalls("ci-rerun", [rerun(false)])).toEqual({
      label: "Could not re-run 1 check",
      failedCount: 1,
    });
    expect(summarizeRaylaneToolCalls("ci-rerun", [rerun()]).label).toBe(
      "Found no failed checks to re-run",
    );
  });

  it("excludes failed and unfinished sends even if the provider reports completed", () => {
    const calls: RaylaneToolSummaryCall[] = [
      completed({ threadId: "success" }, { messageId: "ok", threadId: "success" }),
      completed(
        { threadId: "failed" },
        { isError: true, structuredContent: { threadId: "failed" } },
      ),
      completed({ threadId: "failed" }, [
        { type: "text", text: JSON.stringify({ _tag: "OrchestratorMcpFailure" }) },
      ]),
      { input: { threadId: "cancelled" }, output: undefined, outcome: "unfinished" },
    ];
    expect(summarizeRaylaneToolCalls("thread-send", calls)).toEqual({
      label: "Sent 1 message to 1 thread",
      failedCount: 2,
    });
    expect(summarizeRaylaneToolCalls("thread-send", [calls[1]!])).toEqual({
      label: "Tried to send 1 message to 1 thread",
      failedCount: 1,
    });
  });

  it("does not confuse a child's failure or wait timeout with failure of the orchestration call", () => {
    const failedChild = { taskId: "task-1", status: "failed", summary: "command not found" };
    expect(
      summarizeRaylaneToolCalls("delegate", [
        completed({}, failedChild),
        completed({}, failedChild),
      ]),
    ).toEqual({
      label: "Delegated 1 task",
      failedCount: 0,
    });
    expect(
      summarizeRaylaneToolCalls(
        "task-status",
        Array.from({ length: 4 }, () => completed({ taskId: "task-1" }, failedChild)),
      ).label,
    ).toBe("Checked task status 4 times");
    expect(
      summarizeRaylaneToolCalls("thread-wait", [
        completed({ threadId: "thread-1" }, { threadId: "thread-1", timedOut: true }),
      ]),
    ).toEqual({
      label: "Waited on 1 thread",
      failedCount: 0,
    });
  });

  it("summarizes task list reads and updates", () => {
    expect(
      summarizeRaylaneToolCalls("task-list-read", [completed({ action: "read" }, { steps: [] })]),
    ).toEqual({
      label: "Read the task list 1 time",
      failedCount: 0,
    });
    expect(
      summarizeRaylaneToolCalls("task-list-update", [
        completed({ action: "add" }, { steps: [{ id: "task-1" }] }),
        completed({ action: "update" }, { steps: [{ id: "task-1" }] }),
      ]),
    ).toEqual({
      label: "Updated the task list 2 times",
      failedCount: 0,
    });
    expect(
      summarizeRaylaneToolCalls("task-list-update", [
        { input: { action: "update" }, output: { isError: true }, outcome: "failed" },
      ]),
    ).toEqual({
      label: "Tried to update the task list 1 time",
      failedCount: 1,
    });
  });

  it("extracts answered child question Q&A only from completed respond calls", () => {
    expect(
      extractAnsweredPendingQuestion({
        toolName: "mcp__raylane__raylane_pending_request",
        status: "completed",
        input: {
          action: "respond",
          threadId: "child-1",
          requestId: "req-1",
          answers: { scope: "Keep legacy" },
        },
        output: {
          structuredContent: {
            sequence: 7,
            threadId: "child-1",
            requestId: "req-1",
            questionTextById: { scope: "Should we keep legacy support?" },
            answers: { scope: "Keep legacy" },
          },
        },
      }),
    ).toEqual({
      requestId: "req-1",
      threadId: "child-1",
      questionTextById: { scope: "Should we keep legacy support?" },
      answers: { scope: "Keep legacy" },
    });

    // Historical respond outputs only carry `{ sequence }`, so fall back to call input.
    expect(
      extractAnsweredPendingQuestion({
        toolName: "raylane_pending_request",
        status: "completed",
        input: {
          action: "respond",
          threadId: "child-2",
          requestId: "req-2",
          answers: { q0: "Option B" },
        },
        output: { sequence: 9 },
      }),
    ).toEqual({
      requestId: "req-2",
      threadId: "child-2",
      answers: { q0: "Option B" },
    });

    expect(
      extractAnsweredPendingQuestion({
        toolName: "raylane_pending_request",
        status: "completed",
        input: { action: "read", threadId: "child-1", requestId: "req-1" },
        output: { requestId: "req-1", questions: [] },
      }),
    ).toBeNull();

    expect(
      extractAnsweredPendingQuestion({
        toolName: "raylane_pending_request",
        status: "running",
        input: { action: "respond", threadId: "child-1", requestId: "req-1", answers: { q0: "A" } },
        output: undefined,
      }),
    ).toBeNull();

    expect(
      extractAnsweredPendingQuestion({
        toolName: "raylane_pending_request",
        status: "completed",
        input: { action: "respond", threadId: "child-1", requestId: "req-1", answers: { q0: "A" } },
        output: { isError: true, content: [{ type: "text", text: "already answered" }] },
      }),
    ).toBeNull();
  });

  it("summarizes thread configuration updates and failures", () => {
    expect(
      summarizeRaylaneToolCalls("thread-configure", [
        completed({ coordinator: { enabled: true } }, { sequence: 1 }),
      ]),
    ).toEqual({
      label: "Updated thread configuration 1 time",
      failedCount: 0,
    });
    expect(
      summarizeRaylaneToolCalls("thread-configure", [
        {
          input: { coordinator: { enabled: true, deliveryReview: true } },
          output: { isError: true },
          outcome: "failed",
        },
      ]),
    ).toEqual({
      label: "Tried to update thread configuration 1 time",
      failedCount: 1,
    });
  });
});
