import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@cobyte/client-runtime/environment";
import type { EnvironmentThreadShell } from "@cobyte/client-runtime/state/models";
import {
  createSessionDockPanel,
  createSessionPanelId,
  DOCK_PANEL_DRAG_MIME,
  findGroupContainingPanel,
  V2_OBJECT_DRAG_MIME,
  WORKSPACE_MAIN_PANEL_ID,
} from "@cobyte/client-runtime/state/workspace-layout";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, PlusIcon, SearchIcon, Settings2Icon, XIcon } from "lucide-react";
import { memo, useState, type DragEvent as ReactDragEvent } from "react";

import { APP_BASE_NAME } from "~/branding";
import {
  filterSidebarV2VisibleThreads,
  groupSidebarThreadsByProject,
  hasUnseenCompletion,
  resolveSidebarRowStatus,
  resolveThreadLastVisitedAt,
  searchSidebarThreads,
  sortPinnedThreadsForSidebar,
  sortThreadsForSidebar,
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
import { orderProjectGroupsHierarchically } from "~/sidebarProjectGrouping";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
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
  if (status === "working" || status === "preparing" || status === "waiting") return "working";
  return hasUnseenCompletion(effective) ? "unread" : "idle";
}

const SessionRow = memo(function SessionRow({
  thread,
  active,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly active: boolean;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const localVisitedAt = useUiStateStore((s) => s.threadLastVisitedAtById[key]);
  const tone = rowTone(thread, localVisitedAt);
  const title = thread.title.trim() || thread.id;

  // Same payload as the dock tabs, so a row can be dropped onto any split edge.
  const handleDragStart = (event: ReactDragEvent<HTMLButtonElement>) => {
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
    <button
      type="button"
      className="rl-row"
      data-active={active || undefined}
      data-tone={tone}
      draggable
      onDragStart={handleDragStart}
      onDragEnd={clearActiveV2ObjectDragPayload}
      onClick={() => onOpen(thread)}
    >
      <span className="rl-dot" aria-hidden />
      <span className="rl-row-title">{title}</span>
      <span className="rl-row-time">{formatRelativeTimeLabel(thread.updatedAt)}</span>
    </button>
  );
});

export function RaylaneSidebar() {
  const gt = useGT();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const projects = useProjects();
  const groups = useSidebarProjectGroups();
  const selection = useSidebarProjectSelection(groups);
  const threads = useQuietThreadShells();
  const delegated = useDelegatedUnderParent();
  const expanded = useUiStateStore((s) => s.projectExpandedById);
  const setExpanded = useUiStateStore((s) => s.setProjectExpanded);
  const { defaultProjectRef, handleNewThread, routeThreadRef } = useHandleNewThread();
  const { environments } = useEnvironments();
  const primaryId = usePrimaryEnvironmentId();

  const projectByKey = new Map(projects.map((p) => [`${p.environmentId}:${p.id}`, p] as const));
  const visible = filterSidebarV2VisibleThreads(
    threads,
    selection?.projectKeys ?? null,
    delegated,
    projectByKey,
  );
  const activeKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  const searching = query.trim().length > 0;
  const matches = searching ? searchSidebarThreads(visible, query).titleMatches : [];
  const pinned = sortPinnedThreadsForSidebar(visible.filter((t) => t.pinnedAt != null));
  const folders = groupSidebarThreadsByProject(
    orderProjectGroupsHierarchically(groups).filter((group) => !group.archived),
    visible.filter((t) => t.pinnedAt == null),
    (group) => !group.isScratch,
    projectByKey,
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

  const row = (thread: EnvironmentThreadShell) => (
    <SessionRow
      key={`${thread.environmentId}:${thread.id}`}
      thread={thread}
      active={activeKey === `${thread.environmentId}:${thread.id}`}
      onOpen={openThread}
    />
  );

  const primary = environments.find((env) => env.environmentId === primaryId) ?? environments[0];
  const phase = primary?.connection.phase;

  return (
    <aside className="rl-side" aria-label={gt("Workspace")}>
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

      <nav className="rl-list">
        {searching ? (
          matches.length > 0 ? (
            <section className="rl-group">{matches.map(row)}</section>
          ) : (
            <p className="rl-empty">{gt("No matching sessions")}</p>
          )
        ) : (
          <>
            {pinned.length > 0 ? (
              <section className="rl-group">
                <h6 className="rl-group-head">
                  <span>{gt("Pinned")}</span>
                </h6>
                {pinned.map(row)}
              </section>
            ) : null}
            {folders.map(({ group, threads: groupThreads }) => {
              const open = expanded[group.projectKey] ?? true;
              const projectRef =
                group.memberProjectRefs[0] ?? scopeProjectRef(group.environmentId, group.id);
              return (
                <section key={group.projectKey} className="rl-group">
                  <h6 className="rl-group-head">
                    <button
                      type="button"
                      className="rl-group-toggle"
                      aria-expanded={open}
                      onClick={() => setExpanded(group.projectKey, !open)}
                    >
                      <ChevronRightIcon size={12} aria-hidden data-open={open || undefined} />
                      <span>{group.displayName}</span>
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
                  {open ? sortThreadsForSidebar(groupThreads).map(row) : null}
                </section>
              );
            })}
          </>
        )}
      </nav>

      <footer className="rl-foot">
        <span className="rl-conn" data-phase={phase} aria-hidden />
        <span className="rl-foot-label">
          {primary?.label ?? APP_BASE_NAME} ·{" "}
          {phase === "connected"
            ? gt("Connected")
            : phase === "connecting" || phase === "reconnecting"
              ? gt("Connecting")
              : gt("Offline")}
        </span>
        <button
          type="button"
          className="rl-icon"
          onClick={() => void router.navigate({ to: "/settings" })}
          aria-label={gt("Settings")}
        >
          <Settings2Icon size={15} />
        </button>
      </footer>
    </aside>
  );
}
