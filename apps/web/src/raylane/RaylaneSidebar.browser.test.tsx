import type { ContextMenuItem, EnvironmentId, ProjectId, ThreadId } from "@raylane/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@raylane/client-runtime/state/models";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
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
