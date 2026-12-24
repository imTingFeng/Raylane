import { EnvironmentId, ThreadId } from "@raylane/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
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
  useQuietThreadProjection: (ref: unknown) =>
    !ref
      ? null
      : {
          projection: {
            subagents: [],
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
vi.mock("./RaylaneSubagentCard", () => ({ RaylaneSubagentCard: () => null }));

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
