import type { ContextMenuItem, EnvironmentId, ProjectId, ThreadId } from "@raylane/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@raylane/client-runtime/state/models";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { keepDuringFilter, selectedCutoff } from "./sidebarScope";
import { RaylaneSidebar } from "./RaylaneSidebar";

const envId = "local-env" as EnvironmentId;
const projId = "proj-1" as ProjectId;
const archivedProjId = "proj-archived" as ProjectId;

const mockSettleThread = vi.fn(async () => ({ _tag: "Success" as const }));
const mockUnsettleThread = vi.fn(async () => ({ _tag: "Success" as const }));
const mockPinThread = vi.fn(async () => ({ _tag: "Success" as const }));
const mockUnpinThread = vi.fn(async () => ({ _tag: "Success" as const }));
const mockArchiveThread = vi.fn(async () => ({ _tag: "Success" as const }));
const mockDeleteThread = vi.fn(async () => ({ _tag: "Success" as const }));
const mockContextMenuShow = vi.fn<
  (items: ReadonlyArray<ContextMenuItem<string>>) => Promise<string | null>
>(async () => null);

let mockProjects: EnvironmentProject[] = [];
let mockThreads: EnvironmentThreadShell[] = [];

vi.mock("~/hooks/useThreadActions", () => ({
  useThreadActions: () => ({
    pinThread: mockPinThread,
    confirmAndUnpinThread: mockUnpinThread,
    settleThread: mockSettleThread,
    unsettleThread: mockUnsettleThread,
    archiveThread: mockArchiveThread,
    confirmAndDeleteThread: mockDeleteThread,
  }),
}));
vi.mock("~/hooks/useRenameThread", () => ({
  useRenameThread: () => vi.fn(),
}));
vi.mock("~/hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    defaultProjectRef: { environmentId: envId, projectId: projId },
    handleNewThread: vi.fn(),
    routeThreadRef: null,
  }),
}));
vi.mock("~/hooks/useCopyToClipboard", () => ({
  useCopyToClipboard: () => ({ copyToClipboard: vi.fn() }),
}));
vi.mock("~/hooks/useSidebarProjectGroups", () => ({
  useSidebarProjectGroups: () =>
    mockProjects.map((project) => ({
      id: project.id,
      environmentId: project.environmentId,
      projectKey: `${project.environmentId}:${project.id}`,
      displayName: project.title,
      workspaceRoot: project.workspaceRoot,
      archived: project.archivedAt != null,
      isScratch: false,
      memberProjectRefs: [{ environmentId: project.environmentId, projectId: project.id }],
      parentProjectKey: null,
      updatedAt: project.updatedAt,
    })),
  useSidebarProjectSelection: () => null,
}));
vi.mock("~/state/entities", () => ({
  readEnvironmentServerConfigLoaded: () => true,
  useDelegatedUnderParent: () => new Set<string>(),
  useProjects: () => mockProjects,
  useQuietThreadShells: () => mockThreads,
}));
vi.mock("~/state/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/state/session")>();
  return {
    ...actual,
    readEnvironmentScope: () => true,
  };
});
vi.mock("~/localApi", () => ({
  readLocalApi: () => ({
    contextMenu: { show: mockContextMenuShow },
    dialogs: { confirm: vi.fn(async () => true) },
  }),
}));

function makeProject(
  id: ProjectId,
  title: string,
  archivedAt: string | null = null,
): EnvironmentProject {
  return {
    id,
    environmentId: envId,
    title,
    workspaceRoot: `/repo/${title}`,
    archivedAt,
    updatedAt: "2026-12-25T08:00:00.000Z",
  } as unknown as EnvironmentProject;
}

function makeThread(overrides: {
  id: string;
  title: string;
  projectId?: ProjectId;
  settledOverride?: "settled" | "active" | null;
  settledAt?: string | null;
  pinnedAt?: string | null;
  updatedAt?: string;
}): EnvironmentThreadShell {
  return {
    id: overrides.id as ThreadId,
    environmentId: envId,
    projectId: overrides.projectId ?? projId,
    title: overrides.title,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-25T08:00:00.000Z",
    archivedAt: null,
    settledOverride: overrides.settledOverride ?? null,
    settledAt: overrides.settledAt ?? null,
    pinnedAt: overrides.pinnedAt ?? null,
    pinOrderKey: null,
    activeOrderKey: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastVisitedAt: "2026-12-25T08:00:00.000Z",
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: overrides.id,
      sideChat: false,
    },
    latestRun: null,
    runtime: { status: "idle" },
    modelSelection: null,
    providerInstanceId: "codex",
    worktreePath: null,
    pullRequests: [],
    branchPullRequest: null,
    linkedPullRequest: null,
    issues: [],
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
  } as unknown as EnvironmentThreadShell;
}

it("groups settled threads into a collapsed shelf, preserves search, and exposes settle context menu actions", async () => {
  mockSettleThread.mockClear();
  mockUnsettleThread.mockClear();
  mockContextMenuShow.mockReset();

  mockProjects = [
    makeProject(projId, "Raylane"),
    makeProject(archivedProjId, "OldArchived", "2026-12-01T00:00:00.000Z"),
  ];
  mockThreads = [
    makeThread({ id: "t-active", title: "Active session", updatedAt: "2026-12-25T08:00:00.000Z" }),
    makeThread({
      id: "t-settled-older",
      title: "Older settled session",
      settledOverride: "settled",
      settledAt: "2026-12-10T00:00:00.000Z",
    }),
    makeThread({
      id: "t-settled-newer",
      title: "Newer settled session",
      settledOverride: "settled",
      settledAt: "2026-12-20T00:00:00.000Z",
    }),
    makeThread({
      id: "t-settled-archived-proj",
      title: "Hidden archived project settled",
      projectId: archivedProjId,
      settledOverride: "settled",
      settledAt: "2026-12-22T00:00:00.000Z",
    }),
  ];

  await using screen = await render(<RaylaneSidebar />);

  // Active thread is visible; settled threads are hidden behind collapsed shelf with count 2.
  await expect.element(screen.getByRole("button", { name: "Active session" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Newer settled session" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Older settled session" }).query()).toBeNull();

  const settledToggle = screen.getByRole("button", { name: /Settled/ });
  await expect.element(settledToggle).toHaveAttribute("aria-expanded", "false");
  expect(settledToggle.element().textContent).toContain("2");

  // Expanding Settled shows both non-archived settled threads ordered newest settledAt first.
  await settledToggle.click();
  await expect.element(settledToggle).toHaveAttribute("aria-expanded", "true");
  const settledRows = [...screen.container.querySelectorAll(".rl-row[data-settled]")];
  expect(settledRows).toHaveLength(2);
  expect(settledRows[0]?.textContent).toContain("Newer settled session");
  expect(settledRows[1]?.textContent).toContain("Older settled session");

  // Right-click on active row offers Settle thread and invokes settleThread.
  mockContextMenuShow.mockImplementationOnce(async (items) => {
    expect(items.some((item) => item.id === "settle" && item.label === "Settle thread")).toBe(true);
    return "settle";
  });
  const activeRow = screen
    .getByRole("button", { name: "Active session" })
    .element()
    .closest(".rl-row")!;
  activeRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(mockSettleThread).toHaveBeenCalledTimes(1));
  expect(mockSettleThread).toHaveBeenCalledWith({ environmentId: envId, threadId: "t-active" });

  // Right-click on settled row offers Un-settle thread and invokes unsettleThread.
  mockContextMenuShow.mockImplementationOnce(async (items) => {
    expect(items.some((item) => item.id === "unsettle" && item.label === "Un-settle thread")).toBe(
      true,
    );
    return "unsettle";
  });
  settledRows[0]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(mockUnsettleThread).toHaveBeenCalledTimes(1));
  expect(mockUnsettleThread).toHaveBeenCalledWith({
    environmentId: envId,
    threadId: "t-settled-newer",
  });

  // Collapse Settled again and verify search still finds settled sessions.
  await settledToggle.click();
  expect(screen.getByRole("button", { name: "Older settled session" }).query()).toBeNull();
  const searchInput = screen.getByRole("textbox", { name: "Search sessions" });
  await searchInput.fill("Older settled");
  await expect.element(screen.getByRole("button", { name: "Older settled session" })).toBeVisible();
});

it("switches between project folders and recent activity without duplicating pinned or settled sessions", async () => {
  const secondId = "proj-2" as ProjectId;
  mockProjects = [makeProject(projId, "Alpha"), makeProject(secondId, "Beta")];
  mockThreads = [
    makeThread({ id: "earlier", title: "Earlier", updatedAt: "2026-12-20T08:00:00.000Z" }),
    makeThread({ id: "later", title: "Later", projectId: secondId }),
    makeThread({ id: "pinned", title: "Sticky", pinnedAt: "2026-12-25T08:00:00.000Z" }),
    makeThread({ id: "settled", title: "Old settled", settledOverride: "settled" }),
  ];
  await using screen = await render(<RaylaneSidebar />);
  const titles = () =>
    Array.from(screen.container.querySelectorAll(".rl-row-title"), (el) => el.textContent);
  expect(titles()).toEqual(["Sticky", "Earlier", "Later"]);
  await screen.getByRole("button", { name: "Recent", exact: true }).click();
  expect(titles()).toEqual(["Sticky", "Later", "Earlier"]);
  expect(
    Array.from(screen.container.querySelectorAll(".rl-row-project"), (el) => el.textContent),
  ).toEqual(["Beta", "Alpha"]);
  await screen.getByRole("button", { name: "Projects", exact: true }).click();
  expect(titles()).toEqual(["Sticky", "Earlier", "Later"]);
});

it("keeps approvals and active work during filtering and allows search and restoration", async () => {
  mockProjects = [makeProject(projId, "Alpha")];
  const updatedAt = "2000-01-01T00:00:00.000Z";
  mockThreads = [
    makeThread({ id: "old", title: "Older conversation", updatedAt }),
    {
      ...makeThread({ id: "review", title: "Pending review", updatedAt }),
      hasPendingApprovals: true,
    },
    makeThread({ id: "current", title: "New activity", updatedAt: "2100-01-01T00:00:00.000Z" }),
  ];
  await using screen = await render(<RaylaneSidebar />);
  const row = (name: string) => screen.getByRole("button", { name, exact: true });
  await row("Filter").click();
  await row("5m").click();
  await vi.waitFor(() => expect(row("Older conversation").query()).toBeNull());
  await expect.element(row("Pending review")).toBeVisible();
  await expect.element(row("New activity")).toBeVisible();
  const search = screen.getByRole("textbox", { name: "Search sessions" });
  await search.fill("Older conversation");
  await expect.element(row("Older conversation")).toBeVisible();
  await search.fill("");
  await row("Restore all").click();
  await expect.element(row("Older conversation")).toBeVisible();
  mockContextMenuShow.mockResolvedValueOnce("hide");
  row("Older conversation")
    .element()
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(row("Older conversation").query()).toBeNull());
  await screen.getByRole("button", { name: /Hidden.*1/ }).click();
  await screen.getByRole("button", { name: /Older conversation.*Restore/ }).click();
  await expect.element(row("Older conversation")).toBeVisible();
});

it("measures ranges once, respects local calendar boundaries and protects unfinished work", () => {
  const now = new Date(2026, 11, 27, 12, 45).getTime();
  const cutoff = selectedCutoff("15m", now);
  expect(cutoff).toBe(now - 15 * 60_000);
  expect(selectedCutoff("week", now)).toBe(new Date(2026, 11, 21).getTime());
  expect(selectedCutoff("today", now)).toBe(new Date(2026, 11, 27).getTime());
  expect(selectedCutoff("all", now)).toBeNull();
  const old = makeThread({ id: "old", title: "Old" });
  expect(keepDuringFilter(old, cutoff)).toBe(false);
  expect(
    keepDuringFilter({ ...old, updatedAt: new Date(now - 15 * 60_000).toISOString() }, cutoff),
  ).toBe(true);
  expect(
    keepDuringFilter({ ...old, latestUserMessageAt: new Date(now + 1).toISOString() }, cutoff),
  ).toBe(true);
  expect(keepDuringFilter({ ...old, pinnedAt: old.createdAt }, cutoff)).toBe(true);
  expect(keepDuringFilter({ ...old, hasPendingUserInput: true }, cutoff)).toBe(true);
  expect(keepDuringFilter({ ...old, hasPendingApprovals: true }, cutoff)).toBe(true);
  expect(keepDuringFilter({ ...old, hasActionableProposedPlan: true }, cutoff)).toBe(true);
});

it("keeps pending work reachable in a hidden project without duplicate jump rows", async () => {
  mockProjects = [makeProject(projId, "Alpha")];
  mockThreads = [
    { ...makeThread({ id: "approval", title: "Awaiting access" }), hasPendingApprovals: true },
    makeThread({ id: "old", title: "Other work" }),
  ];
  await using screen = await render(<RaylaneSidebar />);
  const pending = screen.getByRole("button", { name: /Needs attention/ });
  await pending.click();
  expect(
    Array.from(screen.container.querySelectorAll(".rl-row-title")).filter(
      (el) => el.textContent === "Awaiting access",
    ),
  ).toHaveLength(1);
  mockContextMenuShow.mockResolvedValueOnce("hide");
  screen
    .getByRole("button", { name: "Alpha", exact: true })
    .element()
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await vi.waitFor(() =>
    expect(screen.getByRole("button", { name: "Other work" }).query()).toBeNull(),
  );
  await expect.element(screen.getByRole("button", { name: "Awaiting access" })).toBeVisible();
  await screen.getByRole("button", { name: "Restore all" }).click();
  await pending.click();
  await expect.element(screen.getByRole("button", { name: "Other work" })).toBeVisible();
  expect(
    Array.from(screen.container.querySelectorAll(".rl-row-title")).filter(
      (el) => el.textContent === "Awaiting access",
    ),
  ).toHaveLength(1);
});
