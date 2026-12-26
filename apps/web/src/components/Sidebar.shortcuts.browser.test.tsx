import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@raylane/client-runtime/environment";
import {
  createDefaultWorkspaceLayout,
  createSessionDockPanel,
  focusDockGroup,
  splitDockGroup,
} from "@raylane/client-runtime/state/workspace-layout";
import { DEFAULT_CLIENT_SETTINGS } from "@raylane/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { useWorkspaceLayoutStore } from "~/components/workspace/workspaceLayoutStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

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

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@raylane/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+shift+]", command: "thread.next", when: "!previewFocus && !previewOpen" },
    { key: "mod+shift+k", command: "thread.previous", when: "!previewFocus && !previewOpen" },
    { key: "mod+1", command: "thread.jump.1", when: "!previewFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});

it("leaves thread shortcuts and their hints to the preview when their rules exclude it", async () => {
  const [first, second] = [threadWithHistory("thread-a", 1), threadWithHistory("thread-b", 1)];
  using _environment = installFakeEnvironment([first, second]);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Thread ${second.id}`).first()).toBeVisible();

  const previewChrome = document.createElement("div");
  previewChrome.dataset.previewPanelMode = "browser";
  previewChrome.innerHTML = '<button type="button">Reload</button>';
  document.body.append(previewChrome);
  using _chrome = { [Symbol.dispose]: () => previewChrome.remove() };

  const press = () => userEvent.keyboard("{Control>}{Shift>}]{/Shift}{/Control}");
  const jumpHint = () => document.querySelector("[data-jump-hint]");
  const whileHoldingControl = async (assertJumpHints: () => void) => {
    // Every deadline reads as due on subscribe, so hints skip the hold delay.
    let now = Date.parse("2026-01-01T00:00:00.000Z");
    using _clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
    await userEvent.keyboard("{Control>}");
    await act(() => {});
    await vi.waitFor(assertJumpHints);
    await userEvent.keyboard("{/Control}");
  };
  const firstPath = `/${ENVIRONMENT_ID}/${first.id}`;

  await userEvent.click(page.getByRole("button", { name: "Reload" }));
  await press();
  expect(router.history.location.pathname).toBe(firstPath);
  await whileHoldingControl(() => expect(jumpHint()).toBeNull());

  const firstRef = scopeThreadRef(ENVIRONMENT_ID, first.id);
  await act(() => useRightPanelStore.getState().openBrowser(firstRef, null));
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await press();
  expect(router.history.location.pathname).toBe(firstPath);

  await act(() => useRightPanelStore.getState().close(firstRef));
  await press();
  await vi.waitFor(() =>
    expect(router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`),
  );
  await whileHoldingControl(() => expect(jumpHint()).not.toBeNull());
});

it("continues thread traversal from the focused split while the main route stays put", async () => {
  const first = threadWithHistory("split-a", 1);
  const second = threadWithHistory("split-b", 1);
  const third = threadWithHistory("split-c", 1);
  using _environment = installFakeEnvironment([first, second, third]);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const main = createDefaultWorkspaceLayout();
  const split = splitDockGroup(
    main,
    main.activeGroupId,
    "horizontal",
    createSessionDockPanel({ environmentId: ENVIRONMENT_ID, threadId: second.id }),
  );
  useWorkspaceLayoutStore.setState({ layout: focusDockGroup(split, main.activeGroupId) });
  const firstPath = `/${ENVIRONMENT_ID}/${first.id}`;
  const thirdPath = `/${ENVIRONMENT_ID}/${third.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [firstPath] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const sidebar = page.getByRole("complementary", { name: "Workspace" });
  const expectFocused = async (thread: typeof first, path: string) => {
    await expect
      .element(sidebar.getByRole("button", { name: thread.title, exact: true }))
      .toHaveAttribute("aria-current", "page");
    expect(router.history.location.pathname).toBe(path);
  };
  const next = () => userEvent.keyboard("{Control>}{Shift>}]{/Shift}{/Control}");
  const previous = () => userEvent.keyboard("{Control>}{Shift>}k{/Shift}{/Control}");
  await expectFocused(first, firstPath);
  await next();
  await expectFocused(second, firstPath);
  await next();
  await expectFocused(third, thirdPath);
  await previous();
  await expectFocused(second, thirdPath);
  await previous();
  await expectFocused(first, firstPath);

  // Filtering can leave the focused session outside the visible shortcut rows.
  const search = sidebar.getByRole("textbox", { name: "Search sessions" });
  await search.fill(second.title);
  await expect
    .element(sidebar.getByRole("button", { name: first.title, exact: true }))
    .not.toBeInTheDocument();
  await next();
  await expectFocused(second, firstPath);
  await search.fill(third.title);
  await expect
    .element(sidebar.getByRole("button", { name: second.title, exact: true }))
    .not.toBeInTheDocument();
  await previous();
  await expectFocused(third, thirdPath);
});
