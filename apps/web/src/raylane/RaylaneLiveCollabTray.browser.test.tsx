import "~/index.css";
import { EnvironmentId, ThreadId } from "@raylane/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../test/render";
import {
  focusRaylaneLiveAgent,
  RaylaneLiveCollabTray,
  type RaylaneBackgroundWorkProps,
} from "./RaylaneLiveCollabTray";

let startedAtMs: number | undefined;
const approvals = Atom.make([]);
vi.mock("~/state/threads", () => ({ childThreadApprovalsAtom: () => approvals }));
vi.mock("~/state/entities", () => ({
  useQuietThreadShells: () => [],
  useQuietThreadProjection: (ref: { threadId: string } | null) =>
    !ref
      ? null
      : {
          projection: {
            subagents:
              ref.threadId === "collab"
                ? [
                    {
                      id: "docs",
                      childThreadId: "child-docs",
                      status: "running",
                      title: "Write guide",
                    },
                    {
                      id: "review",
                      childThreadId: "child-review",
                      status: "waiting",
                      title: "Subagent: /root/code_review",
                      coordinatorStepKind: "review_delivery",
                    },
                    {
                      id: "setup",
                      childThreadId: "child-setup",
                      status: "completed",
                      title: "Setup",
                    },
                  ]
                : [],
            turnItems: [
              {
                id: "build",
                type: "command_execution",
                status: "running",
                title: "Build",
                input: "npm run build",
                startedAt: DateTime.makeUnsafe(startedAtMs ?? Date.now() - 90_000),
              },
            ],
          },
        },
}));
vi.mock("~/components/chat/CommandOutputPanel", () => ({
  useCommandOutputStreaming: () => false,
  CommandOutputPanel: () => null,
}));
vi.mock("./RaylaneMiniChildWindow", () => ({ RaylaneMiniChildWindow: () => null }));

it("selects a live task from the collapsed tray without duplicating background work", async () => {
  const onStop = vi.fn(async () => {});
  await using screen = await render(
    <div style={{ width: 320 }}>
      <RaylaneLiveCollabTray
        threadRef={{
          environmentId: EnvironmentId.make("local"),
          threadId: ThreadId.make("collab"),
        }}
        onOpenThread={vi.fn()}
        backgroundWork={{
          tasks: [
            { kind: "command", taskId: "build" },
            { kind: "subagent", taskId: "review", childThreadId: ThreadId.make("child-review") },
            {
              kind: "command",
              taskId: "validate",
              description: "Validate workspace configuration",
            },
            { kind: "command", taskId: "collect", description: "Collect desktop artifacts" },
          ],
          turnItems: [],
          stopsGeneration: true,
          stopping: false,
          stopDisabled: false,
          onStop,
        }}
      />
    </div>,
  );
  const collapse = screen.getByRole("button", { name: "Collapse" });
  await collapse.click();
  const count = screen.getByText("Running · 5");
  const stop = screen.getByRole("button", { name: "Stop generation" });
  const strip = screen.getByRole("group", { name: "Running" }).element();
  const left = () => [count, stop].map((item) => item.element().getBoundingClientRect().left);
  const fixed = left();
  await act(() => {
    strip.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
  });
  expect(strip.scrollLeft).toBeGreaterThan(0);
  expect(left()).toEqual(fixed);
  await stop.click();
  expect(onStop).toHaveBeenCalledTimes(1);
  const guide = screen.getByRole("button", { name: "Write guide", exact: true });
  const review = screen.getByRole("button", { name: "Code Review", exact: true });
  await act(() => (guide.element() as HTMLButtonElement).focus());
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(review).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  const selected = screen.container.querySelector<HTMLElement>(
    ".rl-a-item[data-open] .rl-a-item-hd",
  );
  expect(selected?.querySelector(".rl-a-title")?.textContent).toBe("Code Review");
  expect(selected).toBe(document.activeElement);
  await collapse.click();
  await screen.getByRole("button", { name: "Build", exact: true }).click();
  const command = screen.container.querySelector<HTMLElement>(".rl-proc-hd");
  expect(command?.getAttribute("aria-expanded")).toBe("true");
  expect(command).toBe(document.activeElement);
});

it("keeps interrupt actions off individual commands and names the affected work", async () => {
  const threadRef = { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("chat") };
  const view = (backgroundWork?: RaylaneBackgroundWorkProps) => (
    <RaylaneLiveCollabTray
      threadRef={threadRef}
      backgroundWork={backgroundWork}
      onOpenThread={vi.fn()}
    />
  );
  await using screen = await render(view());
  expect(screen.container.querySelectorAll(".rl-proc")).toHaveLength(1);
  expect(screen.getByRole("button", { name: /Stop/ }).query()).toBeNull();
  const work: RaylaneBackgroundWorkProps = {
    tasks: [{ kind: "command", taskId: "build" }],
    turnItems: [],
    stopsGeneration: true,
    stopping: false,
    stopDisabled: false,
    onStop: vi.fn(async () => {}),
  };
  await screen.rerender(view(work));
  expect(screen.container.querySelectorAll(".rl-proc")).toHaveLength(1);
  await expect.element(screen.getByRole("button", { name: "Stop generation" })).toBeVisible();
  await screen.rerender(
    view({
      ...work,
      stopsGeneration: false,
      tasks: [
        { kind: "command", taskId: "lint", command: "npm run lint" },
        { kind: "command", taskId: "test", command: "npm test" },
      ],
    }),
  );
  expect(screen.container.querySelectorAll(".rl-proc button")).toHaveLength(0);
  await screen.getByRole("button", { name: /Stop.*Background work/ }).click();
  expect(work.onStop).toHaveBeenCalledTimes(1);
});

it("times a new command from its start after hours of idle time and reconnects", async () => {
  const mount = Date.UTC(2026, 11, 18);
  const idle = 8 * 60 * 60 * 1000;
  using _timers = fakeTimers({ now: mount });
  const view = () => (
    <RaylaneLiveCollabTray
      threadRef={{ environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("idle") }}
      onOpenThread={vi.fn()}
    />
  );
  try {
    startedAtMs = mount;
    await using screen = await render(view());
    await screen.rerender(<RaylaneLiveCollabTray threadRef={null} onOpenThread={vi.fn()} />);
    vi.advanceTimersByTime(idle);
    startedAtMs = mount + idle;
    await screen.rerender(view());
    const rows = () => screen.container.querySelectorAll(".rl-proc");
    expect(rows()).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_000);
    });
    await screen.rerender(view());
    expect(rows()).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_100);
    });
    expect(rows()).toHaveLength(1);
    await screen.rerender(<RaylaneLiveCollabTray threadRef={null} onOpenThread={vi.fn()} />);
    startedAtMs = mount + idle + 60_100;
    vi.advanceTimersByTime(75_000);
    await screen.rerender(view());
    expect(rows()).toHaveLength(1);
  } finally {
    startedAtMs = undefined;
  }
});

it("isolates reused command IDs and bounds inactive tray choices without losing work", async () => {
  const view = (id: string) => (
    <RaylaneLiveCollabTray
      threadRef={{ environmentId: EnvironmentId.make("local"), threadId: ThreadId.make(id) }}
      onOpenThread={vi.fn()}
    />
  );
  await using screen = await render(view("first"));
  const row = () => screen.container.querySelector<HTMLDivElement>(".rl-proc-hd")!;
  await act(() => row().click());
  expect(row().getAttribute("aria-expanded")).toBe("true");
  await screen.rerender(view("second"));
  expect(row().getAttribute("aria-expanded")).toBe("false");
  await screen.getByRole("button", { name: "Collapse" }).click();
  await screen.rerender(view("first"));
  await screen.getByRole("button", { name: "Collapse" }).click();
  await screen.rerender(view("second"));
  await expect.element(screen.getByRole("button", { name: "Expand" })).toBeVisible();
  await act(() => {
    for (let i = 0; i < 127; i++) focusRaylaneLiveAgent("local:temporary-" + i, "task-" + i);
  });
  expect(row()).not.toBeNull();
  await screen.rerender(view("first"));
  await expect.element(screen.getByRole("button", { name: "Expand" })).toBeVisible();
});
