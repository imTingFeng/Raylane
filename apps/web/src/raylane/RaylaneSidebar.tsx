import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  THREAD_JUMP_KEYBINDING_COMMANDS,
  ThreadId,
  type ContextMenuItem,
} from "@raylane/contracts";
import {
  threadRuntimeCanArchive,
  type EnvironmentThreadShell,
} from "@raylane/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import { selectProjectGroupingSettings } from "@raylane/client-runtime/state/project-grouping";
import { thrownErrorMessage } from "@raylane/client-runtime/errors";
import { m } from "~/i18n/messages";
import { toastManager } from "~/components/ui/toast";
import { SessionTitleInput } from "~/components/chat/v2/SessionTitleInput";
import { V2SessionLinks } from "~/components/workspace/V2SessionLinks";
import { readEnvironmentScope } from "~/state/session";
import { useThreadActions } from "~/hooks/useThreadActions";
import { useRenameThread } from "~/hooks/useRenameThread";
import { useClientSettings } from "~/hooks/useSettings";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { isCommandPaletteOpen, openCommandPalette } from "~/commandPaletteBus";
import { Kbd } from "~/components/ui/kbd";
import { shortcutLabelForCommand } from "~/keybindings";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { registerCommands, type CommandHandlers } from "~/shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
import {
  getSidebarProjectSettingsKey,
  orderProjectGroupsHierarchically,
  type SidebarProjectSnapshot,
} from "~/sidebarProjectGrouping";
import { sortSettledThreads } from "@raylane/client-runtime/state/thread-sort";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@raylane/client-runtime/environment";
import {
  createSessionDockPanel,
  createSessionPanelId,
  DOCK_PANEL_DRAG_MIME,
  findDockGroupById,
  findGroupContainingPanel,
  V2_OBJECT_DRAG_MIME,
  WORKSPACE_MAIN_PANEL_ID,
} from "@raylane/client-runtime/state/workspace-layout";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, PlusIcon, SearchIcon, Settings2Icon, XIcon } from "lucide-react";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type DragEvent as ReactDragEvent,
} from "react";

import { SidebarViewControls } from "./SidebarViewControls";
import {
  activityGroup,
  activityTime,
  keepDuringFilter,
  selectedCutoff,
  type TimeRange,
} from "./sidebarScope";
import { APP_BASE_NAME } from "~/branding";
import { resolveModelBrand } from "./modelAccent";
import {
  filterSidebarV2VisibleThreads,
  groupSidebarThreadsByProject,
  hasUnseenCompletion,
  resolveSidebarRowStatus,
  resolveSidebarThreadDisplayProjectId,
  resolveThreadLastVisitedAt,
  searchSidebarThreads,
  sortPinnedThreadsForSidebar,
  sortThreadsForSidebar,
  threadShortcutContext,
  useThreadJumpHintsVisible,
} from "~/components/Sidebar.logic";
import { useWorkspaceLayoutStore } from "~/components/workspace/workspaceLayoutStore";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import {
  useSidebarProjectGroups,
  useSidebarProjectSelection,
} from "~/hooks/useSidebarProjectGroups";
import {
  clearActiveV2ObjectDragPayload,
  encodeV2ObjectDragPayload,
  setActiveV2ObjectDragPayload,
} from "~/lib/v2ComposerTwoLayerRefs";
import {
  readEnvironmentServerConfigLoaded,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
} from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useUiStateStore } from "~/uiStateStore";

type RowTone = "attention" | "error" | "working" | "unread" | "idle";

function rowTone(thread: EnvironmentThreadShell, localVisitedAt: string | undefined): RowTone {
  const effective = {
    ...thread,
    lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisitedAt),
  };
  const status = resolveSidebarRowStatus(effective);
  if (status === "approval" || status === "input") return "attention";
  if (status === "failed" || status === "limited") return "error";
  if (thread.hasActionableProposedPlan) return "attention";
  if (activityGroup(thread) === "running") return "working";
  return hasUnseenCompletion(effective) ? "unread" : "idle";
}

const SessionRow = memo(function SessionRow({
  thread,
  active,
  jumpLabel,
  projectLabel,
  onOpen,
  onMenu,
  renaming,
  onRename,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly active: boolean;
  readonly projectLabel: string | undefined;
  readonly jumpLabel: string | null;
  readonly onMenu: (event: MouseEvent, thread: EnvironmentThreadShell) => void;
  readonly renaming: boolean;
  readonly onRename: (thread: EnvironmentThreadShell, title: string | null) => void;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const localVisitedAt = useUiStateStore((s) => s.threadLastVisitedAtById[key]);
  const tone = rowTone(thread, localVisitedAt);
  const title = thread.title.trim() || thread.id;
  const brand = resolveModelBrand({
    model: thread.modelSelection?.model,
    providerInstanceId: thread.providerInstanceId,
  });

  // Same payload as the dock tabs, so a row can be dropped onto any split edge.
  const handleDragStart = (event: ReactDragEvent<HTMLDivElement>) => {
    const payload = {
      objectKind: "thread" as const,
      label: title,
      environmentId: thread.environmentId,
      threadId: thread.id,
    };
    setActiveV2ObjectDragPayload(payload);
    event.dataTransfer.effectAllowed = "copyMove";
    event.dataTransfer.setData(
      DOCK_PANEL_DRAG_MIME,
      createSessionPanelId(thread.environmentId, thread.id),
    );
    event.dataTransfer.setData(V2_OBJECT_DRAG_MIME, encodeV2ObjectDragPayload(payload));
  };

  return (
    <div
      className="rl-row"
      onContextMenu={(event) => {
        if (!renaming) onMenu(event, thread);
      }}
      data-active={active || undefined}
      data-settled={thread.settledOverride === "settled" || undefined}
      data-tone={tone}
      draggable={!renaming}
      onDragStart={handleDragStart}
      onDragEnd={clearActiveV2ObjectDragPayload}
    >
      <span
        className="rl-row-rail"
        data-brand={brand}
        data-active-work={tone === "working" || tone === "attention" || undefined}
        aria-hidden
      />
      {renaming ? (
        <SessionTitleInput
          title={title}
          className="min-w-0 flex-1 rounded px-1"
          onFinish={(next) => onRename(thread, next)}
        />
      ) : (
        <>
          <button
            type="button"
            className="rl-row-title"
            aria-current={active ? "page" : undefined}
            onClick={() => onOpen(thread)}
          >
            {title}
          </button>
          {projectLabel && !jumpLabel ? (
            <span className="rl-row-project">{projectLabel}</span>
          ) : null}
          {jumpLabel ? (
            <Kbd aria-hidden data-jump-hint>
              {jumpLabel}
            </Kbd>
          ) : thread.issues?.length ||
            thread.pullRequests.length ||
            thread.branchPullRequest ||
            thread.linkedPullRequest ? (
            <V2SessionLinks thread={thread} isFocused={active} onActivate={onOpen} />
          ) : (
            <span className="rl-row-time">{formatRelativeTimeLabel(thread.updatedAt)}</span>
          )}
        </>
      )}
    </div>
  );
});

export function RaylaneSidebar() {
  const gt = useGT();
  const router = useRouter();
  const sidebar = useRef<HTMLElement>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [activityOpen, setActivityOpen] = useState({ pending: false, running: false });
  const [recent, setRecent] = useState(false);
  const [scope, setScope] = useState<{ range: TimeRange; cutoff: number | null }>({
    range: "all",
    cutoff: null,
  });
  const [retained, setRetained] = useState<ReadonlySet<string>>(new Set());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const restore = (key: string) => {
    if (scope.cutoff !== null && key.startsWith("thread:"))
      setRetained((prev) => new Set(prev).add(key));
    setHidden((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };
  const hide = (key: string) => setHidden((prev) => new Set(prev).add(key));
  const [query, setQuery] = useState("");
  const [settledOpen, setSettledOpen] = useState(false);
  const projects = useProjects();
  const groups = useSidebarProjectGroups();
  const selection = useSidebarProjectSelection(groups);
  const threads = useQuietThreadShells();
  const delegated = useDelegatedUnderParent();
  const expanded = useUiStateStore((s) => s.projectExpandedById);
  const setExpanded = useUiStateStore((s) => s.setProjectExpanded);
  const { defaultProjectRef, handleNewThread, routeThreadRef } = useHandleNewThread();
  // Focusing a split leaves the main pane's route unchanged.
  const focusedSession = useWorkspaceLayoutStore(({ layout }) => {
    const group = findDockGroupById(layout.root, layout.activeGroupId);
    const panel = group && layout.panels[group.activePanelId];
    return panel?.kind === "session" ? panel : null;
  });
  const focusedThreadRef =
    focusedSession?.environmentId && focusedSession.threadId
      ? scopeThreadRef(
          EnvironmentId.make(focusedSession.environmentId),
          ThreadId.make(focusedSession.threadId),
        )
      : routeThreadRef;

  const projectByKey = new Map(projects.map((p) => [`${p.environmentId}:${p.id}`, p] as const));
  const visible = filterSidebarV2VisibleThreads(
    threads,
    selection?.projectKeys ?? null,
    delegated,
    projectByKey,
  );
  const activeKey = focusedThreadRef ? scopedThreadKey(focusedThreadRef) : null;
  const searching = query.trim().length > 0;
  const matches = searching ? searchSidebarThreads(visible, query).titleMatches : [];
  const threadKey = (thread: EnvironmentThreadShell) =>
    "thread:" + scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const groupKey = (group: SidebarProjectSnapshot) => "project:" + group.projectKey;
  const activeGroups = orderProjectGroupsHierarchically(groups).filter((group) => !group.archived);
  const hiddenProjects = new Set(
    activeGroups
      .filter((group) => hidden.has(groupKey(group)))
      .flatMap((group) =>
        group.memberProjectRefs.map((ref) => ref.environmentId + ":" + ref.projectId),
      ),
  );
  const inHiddenProject = (thread: EnvironmentThreadShell) =>
    hiddenProjects.size > 0 &&
    hiddenProjects.has(
      thread.environmentId + ":" + resolveSidebarThreadDisplayProjectId(thread, projectByKey),
    );
  const isHidden = (thread: EnvironmentThreadShell, group = activityGroup(thread)) => {
    const key = threadKey(thread);
    return (
      hidden.has(key) || (!retained.has(key) && !keepDuringFilter(thread, scope.cutoff, group))
    );
  };
  const shown: EnvironmentThreadShell[] = [];
  const hiddenItems = activeGroups
    .filter((group) => hidden.has(groupKey(group)))
    .map((group) => ({ key: groupKey(group), title: group.displayName }));
  const activity: Record<"pending" | "running", EnvironmentThreadShell[]> = {
    pending: [],
    running: [],
  };
  for (const thread of visible) {
    if (projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.archivedAt) continue;
    const group = activityGroup(thread);
    if (group) activity[group].push(thread);
    if (inHiddenProject(thread)) continue;
    if (isHidden(thread, group)) {
      hiddenItems.push({ key: threadKey(thread), title: thread.title.trim() || thread.id });
    } else if (!group || !activityOpen[group]) {
      shown.push(thread);
    }
  }
  const sections = [
    { id: "pending", title: gt("Needs attention") },
    { id: "running", title: gt("Running") },
  ] as const;
  const pinned = sortPinnedThreadsForSidebar(shown.filter((t) => t.pinnedAt != null));
  const nonPinned = shown.filter((t) => t.pinnedAt == null);
  const grouped = groupSidebarThreadsByProject(
    activeGroups,
    nonPinned.filter((t) => t.settledOverride !== "settled"),
    (group) => !group.isScratch,
    projectByKey,
  );
  const recentRows =
    recent && !searching
      ? grouped
          .flatMap(({ group, threads }) =>
            threads.map((thread) => ({
              thread,
              label: group.isScratch ? gt("No project") : group.displayName,
              time: activityTime(thread) ?? Number.NEGATIVE_INFINITY,
            })),
          )
          .sort((a, b) => b.time - a.time)
      : [];
  const projectLabels = new Map(recentRows.map(({ thread, label }) => [thread, label]));
  const folders = grouped
    .filter(({ group }) => !hidden.has(groupKey(group)))
    .map(({ group, threads }) => {
      const open = expanded[group.projectKey] ?? true;
      return {
        group,
        open,
        threads: open && !searching && !recent ? sortThreadsForSidebar(threads) : [],
      };
    });
  const normalRows = recent
    ? recentRows.map(({ thread }) => thread)
    : folders.flatMap((folder) => folder.threads);
  const settled = sortSettledThreads(
    nonPinned.filter(
      (t) =>
        t.settledOverride === "settled" &&
        !projectByKey.get(`${t.environmentId}:${t.projectId}`)?.archivedAt,
    ),
  );

  const openThread = (thread: EnvironmentThreadShell) => {
    // Focus an existing split first; otherwise the main pane follows the route.
    const { layout, activatePanel, focusGroup } = useWorkspaceLayoutStore.getState();
    const panelId = createSessionPanelId(thread.environmentId, thread.id);
    const existing = findGroupContainingPanel(layout.root, panelId);
    const main = findGroupContainingPanel(layout.root, WORKSPACE_MAIN_PANEL_ID);
    if (existing) {
      activatePanel(existing.id, panelId);
      focusGroup(existing.id);
      if (main) return;
    } else if (main) {
      activatePanel(main.id, WORKSPACE_MAIN_PANEL_ID);
      focusGroup(main.id);
    } else {
      useWorkspaceLayoutStore.getState().openPanel(
        createSessionDockPanel({
          environmentId: thread.environmentId,
          threadId: thread.id,
          title: thread.title,
        }),
        { groupId: layout.activeGroupId, position: "center" },
      );
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  const rows = searching
    ? matches
    : [
        ...sections.flatMap(({ id }) => (activityOpen[id] ? activity[id] : [])),
        ...pinned,
        ...normalRows,
        ...(settledOpen ? settled : []),
      ];
  const showHints = useThreadJumpHintsVisible(keybindings, focusedThreadRef);
  const jumpLabels = new Map<EnvironmentThreadShell, string>();
  if (showHints) {
    const context = threadShortcutContext(focusedThreadRef);
    for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries()) {
      const thread = rows[index];
      if (!thread) break;
      const label = shortcutLabelForCommand(keybindings, command, { context });
      if (label) jumpLabels.set(thread, label);
    }
  }

  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- Register shortcuts for the visible rows while this sidebar is mounted.
  useEffect(() => {
    const navigate = (event: KeyboardEvent, index: number) => {
      const target = rows[index];
      if (!target) return false;
      event.preventDefault();
      event.stopPropagation();
      openThread(target);
      return true;
    };
    const step = (event: KeyboardEvent, direction: -1 | 1) => {
      const index = focusedThreadRef
        ? rows.findIndex(
            (t) =>
              t.environmentId === focusedThreadRef.environmentId &&
              t.id === focusedThreadRef.threadId,
          )
        : -1;
      if (index === -1) return navigate(event, direction === 1 ? 0 : rows.length - 1);
      return navigate(event, index + direction);
    };
    const commands: CommandHandlers = {
      "thread.previous": (event) => step(event, -1),
      "thread.next": (event) => step(event, 1),
    };
    for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries()) {
      commands[command] = (event) => navigate(event, index);
    }
    return registerCommands(commands, {
      when: (event) =>
        !event.repeat &&
        !isCommandPaletteOpen() &&
        !isModelPickerOpen() &&
        !sidebar.current?.closest("[inert]") &&
        !(event.target instanceof Element && event.target.closest("[data-keybinding-capture]")),
      context: () => threadShortcutContext(focusedThreadRef),
    });
  }, [openThread, focusedThreadRef, rows]);

  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const rename = useRenameThread();
  const {
    pinThread,
    confirmAndUnpinThread,
    settleThread,
    unsettleThread,
    archiveThread,
    confirmAndDeleteThread,
  } = useThreadActions();
  const confirmArchive = useClientSettings((s) => s.confirmThreadArchive);
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const { copyToClipboard } = useCopyToClipboard({
    onError: () => toastManager.add({ type: "error", title: gt("Failed to copy path") }),
  });
  function finishRename(thread: EnvironmentThreadShell, title: string | null) {
    setRenamingKey(null);
    if (title) void rename(scopeThreadRef(thread.environmentId, thread.id), title);
  }
  async function threadMenu(event: MouseEvent, thread: EnvironmentThreadShell) {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const canOperate = () => readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
    const disabled = !canOperate();
    const path =
      thread.worktreePath ??
      projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.workspaceRoot;
    const isSettled = thread.settledOverride === "settled";
    const items: ContextMenuItem<
      | "rename"
      | "pin"
      | "unpin"
      | "settle"
      | "unsettle"
      | "archive"
      | "delete"
      | "path"
      | "hide"
      | "restore"
    >[] = [
      { id: "rename", label: gt("Rename thread"), disabled },
      {
        id: thread.pinnedAt ? "unpin" : "pin",
        label: thread.pinnedAt ? gt("Unpin thread") : gt("Pin thread"),
        disabled: disabled || !readEnvironmentServerConfigLoaded(ref.environmentId),
      },
      {
        id: isSettled ? "unsettle" : "settle",
        label: isSettled ? gt("Un-settle thread") : gt("Settle thread"),
        disabled: disabled || !readEnvironmentServerConfigLoaded(ref.environmentId),
      },
      { id: "path", label: gt("Copy path"), disabled: !path },
      isHidden(thread)
        ? { id: "restore", label: gt("Restore") }
        : { id: "hide", label: gt("Hide") },
      {
        id: "archive",
        label: gt("Archive thread"),
        separatorBefore: true,
        disabled: disabled || !threadRuntimeCanArchive(thread.runtime),
      },
      {
        id: "delete",
        label: gt("Delete", { $context: "verb, delete the thread" }),
        destructive: true,
        disabled,
      },
    ];
    const action = await api.contextMenu.show(
      items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (!action) return;
    if (action === "hide") return hide(threadKey(thread));
    if (action === "restore") return restore(threadKey(thread));
    if (action === "path") {
      if (path) copyToClipboard(path);
      return;
    }
    if (!canOperate()) return;
    if (action === "rename") {
      setRenamingKey(scopedThreadKey(ref));
      return;
    }
    if (
      action === "archive" &&
      confirmArchive &&
      !(await api.dialogs.confirm(gt('Archive thread "{title}"?', { title: thread.title })))
    )
      return;
    const actions = {
      pin: () => pinThread(ref),
      unpin: () => confirmAndUnpinThread(ref),
      settle: () => settleThread(ref),
      unsettle: () => unsettleThread(ref),
      archive: () => archiveThread(ref),
      delete: () => confirmAndDeleteThread(ref, thread.title),
    };
    const result = await actions[action]();
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Thread action unavailable"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      });
    }
  }
  async function projectMenu(event: MouseEvent, group: SidebarProjectSnapshot) {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const action = await api.contextMenu.show(
      [
        { id: "add", label: gt("Add project") },
        { id: "copy", label: gt("Copy path") },
        { id: "settings", label: gt("Project settings") },
        { id: "hide", label: gt("Hide") },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (action === "hide") hide(groupKey(group));
    if (action === "add") openCommandPalette({ open: "add-project" });
    if (action === "copy") copyToClipboard(group.workspaceRoot);
    if (action === "settings")
      void router.navigate({
        to: "/projects/$projectKey",
        params: { projectKey: getSidebarProjectSettingsKey(group, grouping, projects) },
      });
  }

  const row = (thread: EnvironmentThreadShell) => (
    <SessionRow
      key={`${thread.environmentId}:${thread.id}`}
      thread={thread}
      projectLabel={projectLabels.get(thread)}
      jumpLabel={jumpLabels.get(thread) ?? null}
      active={activeKey === `${thread.environmentId}:${thread.id}`}
      onOpen={openThread}
      onMenu={threadMenu}
      onRename={finishRename}
      renaming={renamingKey === scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
    />
  );

  return (
    <aside ref={sidebar} className="rl-side" aria-label={gt("Workspace")}>
      <div className="rl-brand" data-window-drag>
        <span className="rl-logo" aria-hidden>
          <i />
        </span>
        {APP_BASE_NAME.replace(/ Client$/, "")}
      </div>
      <button
        type="button"
        className="rl-new"
        disabled={!defaultProjectRef}
        onClick={() => defaultProjectRef && void handleNewThread(defaultProjectRef)}
      >
        <PlusIcon size={14} aria-hidden />
        {gt("New Session")}
        <kbd>Ctrl N</kbd>
      </button>
      <label className="rl-search">
        <SearchIcon size={14} aria-hidden />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={gt("Search sessions")}
          aria-label={gt("Search sessions")}
        />
        {searching ? (
          <button type="button" onClick={() => setQuery("")} aria-label={gt("Clear")}>
            <XIcon size={12} />
          </button>
        ) : null}
      </label>

      {!searching && (
        <SidebarViewControls
          recent={recent}
          onRecent={setRecent}
          range={scope.range}
          onRange={(range) => {
            setRetained(new Set());
            setScope({ range, cutoff: selectedCutoff(range, Date.now()) });
          }}
          hidden={hiddenItems}
          onRestore={restore}
          onClear={() => {
            setRetained(new Set());
            setHidden(new Set());
            setScope({ range: "all", cutoff: null });
          }}
        />
      )}
      <nav className="rl-list">
        {searching ? (
          matches.length > 0 ? (
            <section className="rl-group">{matches.map(row)}</section>
          ) : (
            <p className="rl-empty">{gt("No matching sessions")}</p>
          )
        ) : (
          <>
            {sections.map(
              ({ id, title }) =>
                activity[id].length > 0 && (
                  <section key={id} className="rl-group" data-activity={id}>
                    <h6 className="rl-group-head">
                      <button
                        type="button"
                        className="rl-group-toggle"
                        aria-expanded={activityOpen[id]}
                        onClick={() => setActivityOpen((prev) => ({ ...prev, [id]: !prev[id] }))}
                      >
                        <ChevronRightIcon
                          size={12}
                          aria-hidden
                          data-open={activityOpen[id] || undefined}
                        />
                        <span>{title}</span>
                        <span className="rl-group-count">{activity[id].length}</span>
                      </button>
                    </h6>
                    {activityOpen[id] ? activity[id].map(row) : null}
                  </section>
                ),
            )}
            {pinned.length > 0 ? (
              <section className="rl-group">
                <h6 className="rl-group-head">
                  <span>{gt("Pinned")}</span>
                </h6>
                {pinned.map(row)}
              </section>
            ) : null}
            {recent ? (
              <section className="rl-group">{normalRows.map(row)}</section>
            ) : (
              folders.map(({ group, open, threads: groupThreads }) => {
                const projectRef =
                  group.memberProjectRefs[0] ?? scopeProjectRef(group.environmentId, group.id);
                return (
                  <section key={group.projectKey} className="rl-group">
                    <h6
                      className="rl-group-head"
                      onContextMenu={(event) => void projectMenu(event, group)}
                    >
                      <button
                        type="button"
                        className="rl-group-toggle"
                        aria-expanded={open}
                        onClick={() => setExpanded(group.projectKey, !open)}
                      >
                        <ChevronRightIcon size={12} aria-hidden data-open={open || undefined} />
                        <span>{group.isScratch ? gt("No project") : group.displayName}</span>
                      </button>
                      <button
                        type="button"
                        className="rl-group-add"
                        onClick={() => void handleNewThread(projectRef)}
                        aria-label={gt("New session in {project}", { project: group.displayName })}
                      >
                        <PlusIcon size={13} />
                      </button>
                    </h6>
                    {open ? groupThreads.map(row) : null}
                  </section>
                );
              })
            )}
            {settled.length > 0 ? (
              <section className="rl-group rl-group-settled">
                <h6 className="rl-group-head">
                  <button
                    type="button"
                    className="rl-group-toggle"
                    aria-expanded={settledOpen}
                    onClick={() => setSettledOpen((prev) => !prev)}
                  >
                    <ChevronRightIcon size={12} aria-hidden data-open={settledOpen || undefined} />
                    <span>{gt("Settled", { $context: "thread status" })}</span>
                    <span className="rl-group-count">{settled.length}</span>
                  </button>
                </h6>
                {settledOpen ? settled.map(row) : null}
              </section>
            ) : null}
          </>
        )}
      </nav>

      <footer className="rl-foot">
        <button
          type="button"
          className="rl-foot-settings"
          data-directory-settings=""
          onClick={() => void router.navigate({ to: "/settings" })}
        >
          <Settings2Icon size={14} aria-hidden />
          <span>{gt("Settings")}</span>
        </button>
        <button
          type="button"
          className="rl-foot-settings"
          aria-label={gt("Add project")}
          onClick={() => openCommandPalette({ open: "add-project" })}
        >
          <PlusIcon size={14} aria-hidden />
          <span>{gt("Add project")}</span>
        </button>
      </footer>
    </aside>
  );
}
