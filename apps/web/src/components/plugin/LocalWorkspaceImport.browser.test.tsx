import "~/index.css";

import { EnvironmentId, type LocalImportRequest } from "@raylane/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LocalWorkspaceImport } from "./LocalWorkspaceImport";

const invoke = vi.fn();
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => invoke }));
vi.mock("../../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => vi.fn() }));

const env = EnvironmentId.make("local");
const button = (name: string) => page.getByRole("button", { name, exact: true });
const success = (result: unknown) => AsyncResult.success({ result });
const empty = {
  revision: "f".repeat(64),
  source: "C:\\demo\\.raylane\\userdata",
  destination: "C:\\demo\\.raylane\\server\\userdata",
  providerIssue: false,
  projectIssue: false,
  projects: [],
  providers: [],
};

function setup(snapshot: unknown, result: unknown = { providers: [], projects: [] }) {
  const actions: LocalImportRequest[] = [];
  invoke.mockImplementation(
    async ({ input }: { input: { method: string; payload: LocalImportRequest } }) => {
      if (input.method === "getState") return success({ localWorkspaceImport: true });
      expect(input.method).toBe("localWorkspaceImport");
      actions.push(input.payload);
      switch (input.payload.action) {
        case "preview":
          return success(snapshot);
        case "review":
          return success({ requestId: "pending", expiresAt: "2030-01-01T00:00:00.000Z" });
        case "reject":
          return success(null);
        case "approve":
          return success(result);
      }
    },
  );
  return actions;
}

function desktop() {
  vi.stubGlobal("desktopBridge", { manageLocalComponent: vi.fn() });
  return {
    [Symbol.dispose]() {
      vi.unstubAllGlobals();
      invoke.mockReset();
    },
  };
}

describe("Local workspace import", () => {
  it("hides the action for older Servers and never asks them to scan", async () => {
    using _desktop = desktop();
    invoke.mockResolvedValue(success({}));
    await using screen = await render(<LocalWorkspaceImport environmentId={env} />);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke.mock.calls.every(([c]) => c.input.method === "getState")).toBe(true);
    await expect.element(screen.getByTestId("local-workspace-import")).not.toBeInTheDocument();
  });

  it("scans only on demand and cannot submit an empty profile", async () => {
    using _desktop = desktop();
    const actions = setup(empty);
    await using screen = await render(<LocalWorkspaceImport environmentId={env} />);
    await expect.element(screen.getByTestId("local-workspace-import")).toBeVisible();
    expect(actions).toEqual([]);
    await button("Import from Raylane").click();
    await expect.element(page.getByText("Nothing to import")).toBeVisible();
    await expect.element(button("Review selection")).toBeDisabled();
    await button("Cancel").click();
    expect(actions).toEqual([{ action: "preview" }]);
  });

  it("keeps unseen projects selected while filtering and cancels the reviewed subset", async () => {
    const projects = Array.from({ length: 8 }, (_, i) => ({
      id: "p" + i,
      title: "Example " + i,
      root: "D:\\workspace\\中文" + i,
      parent: i === 1 ? "p0" : null,
      status: i === 7 ? "scratch" : "available",
      folders: 0,
      skippedFolders: 0,
    }));
    using _desktop = desktop();
    const actions = setup({ ...empty, projects });
    await using screen = await render(<LocalWorkspaceImport environmentId={env} />);
    await expect.element(screen.getByTestId("local-workspace-import")).toBeVisible();
    await button("Import from Raylane").click();
    await page.getByRole("searchbox", { name: "Search projects" }).fill("中文0");
    await page.getByRole("checkbox", { name: "Example 0" }).click();
    await button("Review selection").click();
    await expect.element(button("Confirm import")).toBeVisible();
    await expect.element(page.getByText("Example 4", { exact: true })).toBeVisible();
    expect(actions[1]).toEqual({
      action: "review",
      selection: {
        revision: empty.revision,
        providers: [],
        projects: ["p2", "p3", "p4", "p5", "p6"],
      },
    });
    await button("Cancel").click();
    await vi.waitFor(() => expect(actions[2]).toEqual({ action: "reject", requestId: "pending" }));
  });

  it("confirms the exact provider selection and separates summary and skill discovery", async () => {
    using _desktop = desktop();
    const actions = setup(
      {
        ...empty,
        providers: [
          {
            id: "codex",
            label: "Local Codex",
            driver: "codex",
            status: "available",
            context: "native",
            targets: [],
          },
        ],
      },
      {
        projects: [],
        providers: [
          { id: "codex", targetId: "codex", status: "created", memorySummary: true, skillCount: 2 },
        ],
      },
    );
    const open = vi.fn();
    await using screen = await render(
      <LocalWorkspaceImport environmentId={env} onProviders={open} />,
    );
    await expect.element(screen.getByTestId("local-workspace-import")).toBeVisible();
    await button("Import from Raylane").click();
    await button("Review selection").click();
    await button("Confirm import").click();
    await expect
      .element(page.getByText("Memory summary found · Skills reported · 2"))
      .toBeVisible();
    const selection = {
      revision: empty.revision,
      providers: [{ sourceId: "codex", targetId: null }],
      projects: [],
    };
    expect(actions.slice(1)).toEqual([
      { action: "review", selection },
      { action: "approve", requestId: "pending", selection },
    ]);
    await button("Provider settings").click();
    expect(open).toHaveBeenCalledOnce();
  });
});
