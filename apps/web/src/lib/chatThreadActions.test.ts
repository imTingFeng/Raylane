import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type ModelSelection,
} from "@raylane/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  resolveNewThreadModelSelectionOverride,
  startNewThreadFromContext,
} from "./chatThreadActions";

const PROJECT_DEFAULT_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "project-default",
};
const CARRIED_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "carried-model",
};

describe("chatThreadActions", () => {
  it("uses the only selected project and waits for a choice if the scope is ambiguous", async () => {
    const environmentId = EnvironmentId.make("local");
    const active = { environmentId, projectId: ProjectId.make("active") };
    const selected = { environmentId, projectId: ProjectId.make("selected") };
    const handleNewThread = vi.fn().mockResolvedValue(undefined);
    const context = {
      activeThread: active,
      activeDraftThread: null,
      defaultProjectRef: active,
      handleNewThread,
    };
    const selection = {
      keys: ["selected"],
      refs: [selected],
      projectKeys: new Set(["local:selected"]),
    };
    expect(await startNewThreadFromContext({ ...context, projectScope: selection })).toBe(true);
    expect(handleNewThread).toHaveBeenCalledWith(selected);
    expect(
      await startNewThreadFromContext({
        ...context,
        projectScope: { ...selection, keys: ["selected", "loading"] },
      }),
    ).toBe(false);
    expect(handleNewThread).toHaveBeenCalledOnce();
  });

  it("does not carry a non-explicit model from the destination draft back into itself", () => {
    expect(
      resolveNewThreadModelSelectionOverride({
        projectDefaultSelection: null,
        carrySelection: CARRIED_SELECTION,
        carrySourceDraftId: "draft-a",
        destinationDraftId: "draft-a",
      }),
    ).toBeNull();
  });

  it("keeps the project default above any carried selection", () => {
    expect(
      resolveNewThreadModelSelectionOverride({
        projectDefaultSelection: PROJECT_DEFAULT_SELECTION,
        carrySelection: CARRIED_SELECTION,
        carrySourceDraftId: "draft-a",
        destinationDraftId: "draft-b",
      }),
    ).toEqual(PROJECT_DEFAULT_SELECTION);
  });
});
