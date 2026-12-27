import { createMemoryHistory } from "@tanstack/react-router";
import {
  createSessionPanelId,
  DOCK_PANEL_DRAG_MIME,
  V2_OBJECT_DRAG_MIME,
} from "@raylane/client-runtime/state/workspace-layout";
import { DEFAULT_CLIENT_SETTINGS } from "@raylane/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import {
  decodeV2ObjectDragPayload,
  getActiveV2ObjectDragPayload,
} from "~/lib/v2ComposerTwoLayerRefs";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { makeThreadFixture } from "../test-fixtures";
import { SidebarSearchResultRow } from "./sidebar/SidebarThreadRow";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("keeps the thread title and dock payload while dragging a result from a collapsed folder", async () => {
  await page.viewport(1400, 900);
  const [first, second] = [threadWithHistory("visible", 1), threadWithHistory("search-target", 1)];
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const sidebar = page.getByRole("complementary", { name: "Workspace" });
  const folder = sidebar.getByRole("button", { name: "render", exact: true });
  await expect.element(folder).toHaveAttribute("aria-expanded", "true");
  const secondRow = sidebar.getByRole("button", { name: second.title, exact: true });
  await expect.element(secondRow).toBeInTheDocument();
  await userEvent.click(folder);
  await expect.element(folder).toHaveAttribute("aria-expanded", "false");
  await expect.element(secondRow).not.toBeInTheDocument();
  await userEvent.fill(sidebar.getByRole("textbox", { name: "Search sessions" }), "search-target");
  await expect.element(secondRow).toBeVisible();
  const row = secondRow.element().closest('[draggable="true"]');
  if (!row) throw new Error("Search result is not draggable.");
  const dataTransfer = new DataTransfer();
  const dispatch = (target: Element, type: string) =>
    act(() => {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    });
  const expected = {
    objectKind: "thread",
    label: second.title,
    environmentId: ENVIRONMENT_ID,
    threadId: second.id,
  };
  await dispatch(row, "dragstart");
  try {
    expect(dataTransfer.getData(DOCK_PANEL_DRAG_MIME)).toBe(
      createSessionPanelId(ENVIRONMENT_ID, second.id),
    );
    expect(decodeV2ObjectDragPayload(dataTransfer.getData(V2_OBJECT_DRAG_MIME))).toEqual(expected);
    // The browser uses the source row as its drag image. The dock reads the active payload
    // during dragover, when native dataTransfer contents are protected.
    for (const target of [row, page.getByRole("main").element(), row]) {
      await dispatch(target, "dragover");
      expect(row.textContent).toContain(second.title);
      expect(getActiveV2ObjectDragPayload()).toEqual(expected);
    }
  } finally {
    await dispatch(row, "dragend");
  }
  expect(getActiveV2ObjectDragPayload()).toBeNull();
  await userEvent.click(sidebar.getByRole("button", { name: "Clear" }));
  await expect.element(folder).toHaveAttribute("aria-expanded", "false");
  await expect.element(secondRow).not.toBeInTheDocument();
});

it("keeps focus in the search box when a click picks a search result", async () => {
  const onSelect = vi.fn();
  await using screen = await render(
    <>
      <input aria-label="Search threads" />
      <ul role="listbox">
        <SidebarSearchResultRow
          isSettled={false}
          thread={makeThreadFixture({ title: "Invoice export" })}
          project={null}
          projectDisplayName={null}
          environmentLabel={null}
          environmentMachine="server"
          providerEntryByInstanceId={new Map()}
          isHighlighted={false}
          isRouteActive={false}
          resultId="result-0"
          searchMatch={null}
          searchQuery="invoice"
          onHighlight={() => {}}
          onSelect={onSelect}
          onContextMenu={() => {}}
          onFileDropThreads={() => {}}
        />
      </ul>
    </>,
  );
  const search = screen.getByRole("textbox", { name: "Search threads" });
  await userEvent.click(search);
  await userEvent.click(screen.getByRole("option"));
  expect(onSelect).toHaveBeenCalledOnce();
  // Picking clears the results; a focused result would drop focus, and its recovery scrolls the list.
  await expect.element(search).toHaveFocus();
});
