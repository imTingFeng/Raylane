import type { AtomCommandResult } from "@raylane/client-runtime/state/runtime";
import { EnvironmentId, ThreadId } from "@raylane/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../test/render";
import { RaylaneSubagentCard } from "./RaylaneSubagentCard";

const startTurn = vi.fn<(input: unknown) => Promise<AtomCommandResult<void, Error>>>();
const openThread = vi.fn();

vi.mock("~/state/use-orchestration-command", () => ({ useOrchestrationCommand: () => startTurn }));
vi.mock("~/state/session", () => ({
  useEnvironmentScope: (environmentId: string) => environmentId !== "viewer",
}));
vi.mock("~/state/threads", () => ({ threadEnvironment: { startTurn: {} } }));
vi.mock("~/components/ChatMarkdown", () => ({ default: () => null }));
vi.mock("~/components/chat/ComposerPendingApprovalActions", () => ({
  ComposerPendingApprovalActions: () => null,
}));
vi.mock("~/state/entities", () => ({
  useThreadProjection: () => null,
  useQuietThreadShells: () =>
    ["provider", "mcp"].map((creationSource) => {
      const lineage = { parentThreadId: "parent", relationshipToParent: "subagent" };
      return {
        environmentId: "local",
        id: creationSource,
        title: creationSource === "provider" ? "Native" : "Delegated",
        archivedAt: null,
        deletedAt: null,
        createdAt: null,
        lineage,
        source: { lineage, creationSource },
      };
    }),
}));

function card(id: string, environment = "local", variant: "tray" | "event" = "tray") {
  return (
    <RaylaneSubagentCard
      agent={{
        id,
        environmentId: EnvironmentId.make(environment),
        childThreadId: ThreadId.make(id),
        title: id,
        origin: "app_owned",
        status: "running",
        startedAt: null,
        completedAt: null,
      }}
      variant={variant}
      expanded={id !== "parent"}
      showL2Children
      onToggle={vi.fn()}
      onOpenThread={openThread}
      approvals={[]}
    />
  );
}

it("keeps drafts per environment and child across tray and history mounts and opens the selected panel", async () => {
  await using screen = await render(card("Design"));
  const input = screen.getByRole("textbox", { name: "Message Design" });
  await input.fill("Local notes");
  await screen.rerender(card("Review"));
  await expect.element(screen.getByRole("textbox")).toHaveValue("");
  await screen.getByRole("textbox").fill("Other notes");
  await screen.rerender(card("Design", "remote"));
  await expect.element(input).toHaveValue("");
  await input.fill("Remote notes");
  await screen.rerender(<></>);
  await screen.rerender(card("Design", "local", "event"));
  await expect.element(input).toHaveValue("Local notes");
  await screen.getByRole("button", { name: "Open in side panel" }).click();
  expect(openThread).toHaveBeenCalledWith("Design", "panel");
  await screen.rerender(card("Design", "remote"));
  await expect.element(input).toHaveValue("Remote notes");
  await screen.rerender(card("Review"));
  await expect.element(screen.getByRole("textbox")).toHaveValue("Other notes");
});

it("keeps a failed reply for retry and clears only the submitted revision after a late success", async () => {
  const retry = Promise.withResolvers<AtomCommandResult<void, Error>>();
  startTurn
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Connection lost"))))
    .mockReturnValueOnce(retry.promise)
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  await using screen = await render(card("Build"));
  const input = screen.getByRole("textbox", { name: "Message Build" });
  const send = screen.getByRole("button", { name: "Send" });
  await input.fill("Run lint");
  await send.click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Connection lost");
  await expect.element(input).toHaveValue("Run lint");
  await send.click();
  await screen.rerender(card("Build", "local", "event"));
  await expect.element(send).toBeDisabled();
  expect(screen.getByRole("alert").query()).toBeNull();
  await input.fill("Different text");
  await input.fill("Run lint");
  await act(async () => {
    retry.resolve(AsyncResult.success(undefined));
    await retry.promise;
  });
  await expect.element(send).toBeEnabled();
  await expect.element(input).toHaveValue("Run lint");
  await send.click();
  await expect.element(input).toHaveValue("");
  expect(startTurn).toHaveBeenLastCalledWith({
    environmentId: "local",
    input: expect.objectContaining({
      threadId: "Build",
      dispatchMode: "queue",
      message: expect.objectContaining({ text: "Run lint" }),
    }),
  });
});

it("keeps a pending reply on its original thread when switching targets and respects viewer access", async () => {
  const pending = Promise.withResolvers<AtomCommandResult<void, Error>>();
  startTurn.mockReturnValueOnce(pending.promise);
  await using screen = await render(card("Audit", "viewer"));
  expect(screen.getByRole("textbox").query()).toBeNull();
  await screen.rerender(card("Audit", "remote"));
  await screen.getByRole("textbox").fill("Check the report");
  await screen.getByRole("button", { name: "Send" }).click();
  expect(startTurn).toHaveBeenLastCalledWith({
    environmentId: "remote",
    input: expect.objectContaining({ threadId: "Audit" }),
  });
  await screen.rerender(card("Audit"));
  await screen.getByRole("textbox").fill("Leave this draft alone");
  await act(async () => {
    pending.resolve(AsyncResult.failure(Cause.fail(new Error("Rejected"))));
    await pending.promise;
  });
  expect(screen.getByRole("alert").query()).toBeNull();
  await expect.element(screen.getByRole("textbox")).toHaveValue("Leave this draft alone");
  await screen.rerender(card("Audit", "remote"));
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Rejected");
  await expect.element(screen.getByRole("textbox")).toHaveValue("Check the report");
});

it("only offers replies for app-owned nested children before their projections load", async () => {
  await using screen = await render(card("parent"));
  await screen
    .getByRole("button", { name: /Native/ })
    .first()
    .click();
  await expect.element(screen.getByRole("button", { name: "Open in side panel" })).toBeVisible();
  expect(screen.getByRole("textbox").query()).toBeNull();
  await screen
    .getByRole("button", { name: /Delegated/ })
    .first()
    .click();
  await expect.element(screen.getByRole("textbox", { name: "Message Delegated" })).toBeVisible();
});
