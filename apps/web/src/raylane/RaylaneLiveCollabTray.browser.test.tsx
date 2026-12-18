import { EnvironmentId, ThreadId } from "@cobyte/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { RaylaneLiveCollabTray, type RaylaneBackgroundWorkProps } from "./RaylaneLiveCollabTray";

const approvals = Atom.make([]);
vi.mock("~/state/threads", () => ({ childThreadApprovalsAtom: () => approvals }));
vi.mock("~/state/entities", () => ({
  useQuietThreadShells: () => [],
  useQuietThreadProjection: () => ({
    projection: {
      subagents: [],
      turnItems: [
        {
          id: "build",
          type: "command_execution",
          status: "running",
          title: "Build",
          input: "npm run build",
          startedAt: DateTime.makeUnsafe(Date.now() - 90_000),
        },
      ],
    },
  }),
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
