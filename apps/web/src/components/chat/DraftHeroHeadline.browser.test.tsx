import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@raylane/client-runtime/environment";
import {
  createDefaultWorkspaceLayout,
  setDirectoryMode,
} from "@raylane/client-runtime/state/workspace-layout";
import { ProjectId } from "@raylane/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@raylane/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { openCommandPalette } from "~/commandPaletteBus";
// Load the split route's chat and dock modules before timing the project picker workflow.
import "~/components/ChatView";
import "~/raylane/RaylaneShell";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { useWorkspaceLayoutStore } from "../workspace/workspaceLayoutStore";
import { persistState, useUiStateStore } from "~/uiStateStore";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

async function setUpDirectory(width = 1400) {
  const previous = useWorkspaceLayoutStore.getState().layout;
  const previousUi = useUiStateStore.getState();
  const { innerWidth, innerHeight } = window;
  await page.viewport(width, 900);
  // Other browser files can leave the main draft behind a saved dock tab.
  useWorkspaceLayoutStore.setState({
    layout: setDirectoryMode(createDefaultWorkspaceLayout(), "docked"),
  });
  useUiStateStore.getState().setSidebarProjectScopeKeys([]);
  return {
    [Symbol.asyncDispose]() {
      // The browser can discard the frame before its debounced storage write runs.
      useUiStateStore.setState(previousUi);
      persistState(previousUi);
      useWorkspaceLayoutStore.setState({ layout: previous });
      return page.viewport(innerWidth, innerHeight);
    },
  };
}

function draftProjectPicker() {
  return page.getByRole("heading").getByRole("combobox");
}

it("keeps two empty folders and limits both new-thread pickers until All projects is chosen", async () => {
  // The project filter lives in the session directory, exposed by the narrow-screen drawer.
  await using _directory = await setUpDirectory(740);
  const other = threadWithHistory("outside", 1);
  using _environment = installFakeEnvironment([other], {
    extraProjects: [
      { id: ProjectId.make("project-alpha"), title: "alpha" },
      { id: ProjectId.make("project-beta"), title: "beta" },
    ],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${other.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const drawer = page.getByRole("button", { name: "Open session directory drawer" });
  await userEvent.click(drawer);
  await userEvent.click(page.getByRole("button", { name: "Dock session directory" }));
  const outside = page.getByRole("button", { name: other.title, exact: true });
  await expect.element(outside).toBeVisible();
  const projects = page.getByRole("button", { name: "Filter by project" });
  await expect.element(projects).toBeVisible();
  await userEvent.click(projects);
  for (const name of ["alpha", "beta"]) {
    await userEvent.click(page.getByRole("menuitemcheckbox", { name }));
  }
  await userEvent.keyboard("{Escape}");
  await expect.element(outside).not.toBeInTheDocument();
  for (const name of ["alpha", "beta"]) {
    await expect
      .element(page.getByRole("button", { name: `New session in ${name}`, exact: true }))
      .toBeVisible();
  }

  const expectFilteredOptions = async () => {
    await expect.element(page.getByRole("option", { name: /alpha/ })).toBeVisible();
    await expect.element(page.getByRole("option", { name: /beta/ })).toBeVisible();
    expect(page.getByRole("option").elements()).toHaveLength(2);
  };
  openCommandPalette({ open: "new-thread-in" });
  await expectFilteredOptions();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(
    page
      .getByRole("region", { name: "Pinned quick commands" })
      .getByRole("button", { name: "New thread", exact: true }),
  );
  await expectFilteredOptions();
  await userEvent.click(page.getByRole("option", { name: /beta/ }));
  const picker = draftProjectPicker();
  await expect.element(picker).toBeVisible();
  await expect.element(picker).toHaveTextContent("beta");
  await userEvent.click(picker);
  await expectFilteredOptions();
  await userEvent.keyboard("{Escape}");

  await userEvent.click(page.getByLabelText("Switch target project"));
  await expectFilteredOptions();
  await userEvent.keyboard("{Escape}");

  // A link is still accessible, but it must not reset the filter or seed the next home draft.
  await router.navigate({ href: `/${ENVIRONMENT_ID}/${other.id}` });
  await vi.waitFor(() => expect(document.querySelector("[data-draft-project-trigger]")).toBeNull());
  await expect.element(outside).not.toBeInTheDocument();
  await router.navigate({ to: "/" });
  await expect.element(picker).toBeVisible();
  await vi.waitFor(() => expect(picker.element().textContent).toMatch(/^(alpha|beta)$/));
  // The new home route opens a fresh narrow workspace with the directory tucked away.
  await userEvent.click(drawer);
  await userEvent.click(projects);
  await userEvent.click(page.getByRole("menuitemcheckbox", { name: "All projects" }));
  await userEvent.keyboard("{Escape}");
  await expect.element(outside).toBeVisible();
});

it("the new-thread project picker follows the manual sidebar project order", async () => {
  await using _directory = await setUpDirectory();
  using _environment = installFakeEnvironment([], {
    extraProjects: [
      { id: ProjectId.make("project-alpha"), title: "alpha" },
      { id: ProjectId.make("project-beta"), title: "beta" },
    ],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    sidebarProjectSortOrder: "manual",
  });
  useUiStateStore.setState({
    projectOrder: [
      `${ENVIRONMENT_ID}:/workspace/beta`,
      `${ENVIRONMENT_ID}:/workspace/render`,
      `${ENVIRONMENT_ID}:/workspace/alpha`,
    ],
  });
  const draftId = DraftId.make("draft-manual-order");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);

  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  // The shell snapshot has arrived once the sidebar lists the project.
  await expect.element(page.getByRole("button", { name: "New session in render" })).toBeVisible();
  const picker = draftProjectPicker();
  await expect.element(picker).toBeVisible();
  await expect.element(picker).toHaveTextContent("render");
  await userEvent.click(picker);
  await expect.element(page.getByRole("option", { name: "beta" })).toBeVisible();

  // The draft's own project leads; the rest keep the sidebar's order.
  await vi.waitFor(() => {
    expect(
      page
        .getByRole("option")
        .elements()
        .map((option) => option.textContent),
    ).toEqual([
      expect.stringMatching(/render$/),
      expect.stringMatching(/beta$/),
      expect.stringMatching(/alpha$/),
      "Add project",
    ]);
  });
});
