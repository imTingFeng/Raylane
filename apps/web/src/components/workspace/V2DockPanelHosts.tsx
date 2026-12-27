import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@raylane/client-runtime/environment";
import { threadRuntimeIsActive } from "@raylane/client-runtime/state/shell";
import {
  dockPanelDefaultTitle,
  type DockDirectoryMode,
  type DockPanelDescriptor,
  type DockPanelKind,
  type WorkspaceLayoutPresetId,
} from "@raylane/client-runtime/state/workspace-layout";
import {
  AuthTerminalOperateScope,
  EnvironmentId,
  ThreadId,
  TurnItemId,
  type ScopedThreadRef,
} from "@raylane/contracts";
import {
  projectScriptCwd,
  projectScriptRuntimeEnv,
  resolveProjectScripts,
} from "@raylane/shared/projectScripts";
import { resolveTerminalSessionLabel } from "@raylane/shared/terminalLabelsCopy";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "~/appearanceFonts";
import V2SideThreadPane from "~/components/chat/v2/V2SideThreadPane";
import { V2AuxPanelHeader } from "~/components/chat/v2/V2AuxPanelHeader";
import DiffPanel from "~/components/DiffPanel";
import FileBrowserPanel from "~/components/files/FileBrowserPanel";
import FilePreviewPanel from "~/components/files/FilePreviewPanel";
import { PreviewPanel } from "~/components/preview/PreviewPanel";
import { V2SettingsSurface } from "~/components/settings/v2/V2SettingsSurface";
import { useThreadTerminalActions } from "~/components/terminal/useThreadTerminalActions";
import { ThreadRouteView } from "~/components/ThreadRouteView";
import { Button } from "~/components/ui/button";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useWorkspaceRevision } from "~/hooks/useWorkspaceRevision";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import {
  updateClientSettings,
  useClientSettings,
  useEnvironmentSettings,
} from "~/hooks/useSettings";
import { confirmTerminalClose, isTerminalCloseConfirmPending } from "~/lib/terminalCloseConfirm";
import { focusTerminal } from "~/lib/terminalFocus";
import { ensureLocalApi } from "~/localApi";
import { usePreviewAnnotationSender, useThreadPreviewState } from "~/previewStateStore";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useProject, useQuietThreadShell, useThreadStatus } from "~/state/entities";
import { environmentThreadDetails } from "~/state/threads";
import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { terminalEnvironment } from "~/state/terminal";
import { useTerminalDrawerSessions } from "~/state/terminalSessions";
import { useAtomCommand } from "~/state/use-atom-command";
import { TerminalViewport } from "~/terminal/TerminalViewport";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "~/terminalUiStateStore";
import type { ThreadRouteTarget } from "~/threadRoutes";
import { useTerminalContextTarget } from "./activeChatActionsBridge";
import { DockPanelKindIcon } from "./quickCommandIcons";
import { V2SessionDirectory } from "./V2SessionDirectory";
import { useWorkspaceLayoutStore } from "./workspaceLayoutStore";

export function V2SessionDirectoryPane({
  directoryMode,
  onSessionActivated,
  onToggleDirectoryMode,
  onOpenPanel,
  onApplyPreset,
}: {
  readonly directoryMode: DockDirectoryMode;
  readonly onSessionActivated?: (() => void) | undefined;
  readonly onToggleDirectoryMode: () => void;
  readonly onOpenPanel: (kind: Exclude<DockPanelKind, "workspace-main">) => void;
  readonly onApplyPreset: (preset: WorkspaceLayoutPresetId) => void;
}) {
  return (
    <div
      data-v2-panel-kind="session-directory"
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      <V2SessionDirectory
        directoryMode={directoryMode}
        onSessionActivated={onSessionActivated}
        onToggleDirectoryMode={onToggleDirectoryMode}
        onOpenPanel={onOpenPanel}
        onApplyPreset={onApplyPreset}
      />
    </div>
  );
}

function useResolvedThreadContext(target: ThreadRouteTarget) {
  const draftSession = useComposerDraftStore((store) =>
    target.kind === "draft" ? store.getDraftSession(target.draftId) : null,
  );
  const threadRef: ScopedThreadRef | null =
    target.kind === "server"
      ? target.threadRef
      : draftSession
        ? scopeThreadRef(draftSession.environmentId, draftSession.threadId)
        : null;
  const serverThread = useQuietThreadShell(threadRef);
  const draftThread = useComposerDraftStore((store) =>
    threadRef ? store.getDraftThreadByRef(threadRef) : null,
  );
  const projectRef = serverThread
    ? scopeProjectRef(serverThread.environmentId, serverThread.projectId)
    : draftThread
      ? scopeProjectRef(draftThread.environmentId, draftThread.projectId)
      : draftSession
        ? scopeProjectRef(draftSession.environmentId, draftSession.projectId)
        : null;
  const project = useProject(projectRef);
  const worktreePath =
    serverThread?.worktreePath ?? draftThread?.worktreePath ?? draftSession?.worktreePath ?? null;
  const cwd = project
    ? projectScriptCwd({ project: { cwd: project.workspaceRoot }, worktreePath })
    : null;
  const runtimeEnv = project
    ? projectScriptRuntimeEnv({ project: { cwd: project.workspaceRoot }, worktreePath })
    : undefined;
  const composerDraftTarget: ScopedThreadRef | DraftId | null =
    target.kind === "server" ? target.threadRef : target.draftId;

  return {
    threadRef,
    project,
    worktreePath,
    cwd,
    runtimeEnv,
    composerDraftTarget,
  };
}

function V2TerminalAuxPane({
  panel,
  target,
  isActive,
  isDocked,
  onToggleFloat,
  onPark,
}: {
  readonly panel: DockPanelDescriptor;
  readonly target: ThreadRouteTarget;
  readonly isActive: boolean;
  readonly isDocked: boolean;
  readonly onToggleFloat?: (() => void) | undefined;
  readonly onPark: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { threadRef, project, worktreePath, cwd, runtimeEnv } = useResolvedThreadContext(
    resolveSessionPanelTarget(panel, target),
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const canOperateTerminal = useEnvironmentScope(
    threadRef?.environmentId ?? null,
    AuthTerminalOperateScope,
  );
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const terminalUiState = useTerminalUiStateStore((state) =>
    selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef),
  );
  const storeNewTerminal = useTerminalUiStateStore((state) => state.newTerminal);
  const storeSetActiveTerminal = useTerminalUiStateStore((state) => state.setActiveTerminal);
  const storeCloseTerminal = useTerminalUiStateStore((state) => state.closeTerminal);
  const terminalActions = useThreadTerminalActions(threadRef);
  const addTerminalContext = useTerminalContextTarget(threadRef);
  const clearTerminalCommand = useAtomCommand(terminalEnvironment.clear, { reportFailure: false });
  const environmentId = threadRef?.environmentId ?? null;
  const threadId = threadRef?.threadId ?? null;
  const feed = useTerminalDrawerSessions(environmentId, threadId);
  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- reconcile host PTY snapshots with pending local launches and closes
  useEffect(() => {
    if (!feed || !environmentId || !threadId) return;
    useTerminalUiStateStore.getState().reconcileTerminalIds(
      scopeThreadRef(environmentId, threadId),
      feed.sessions.map((session) => session.target.terminalId),
      feed.snapshotId,
    );
  }, [environmentId, feed, threadId]);
  const terminalIds = terminalUiState.terminalIds;
  const activeTerminalId = terminalIds.includes(terminalUiState.activeTerminalId)
    ? terminalUiState.activeTerminalId
    : (terminalIds[0] ?? "");

  const labelById = new Map<string, string>();
  for (const session of feed?.sessions ?? []) {
    labelById.set(
      session.target.terminalId,
      resolveTerminalSessionLabel(session.target.terminalId, session.state.summary, messages),
    );
  }
  const shellTabs = terminalIds.map((id, index) => ({
    id,
    label: labelById.get(id) ?? gt("Shell {index}", { index: index + 1 }),
  }));

  const handleNewShell = () => {
    if (!threadRef || !cwd) return;
    const launched = terminalActions.launchTerminal({
      place: (terminalId) => storeNewTerminal(threadRef, terminalId),
      location: { cwd, worktreePath },
    });
    if (!launched) return;
    if (isActive) focusTerminal(threadRef, launched.terminalId);
    void launched.result;
  };

  const handleSwitchShell = (terminalId: string) => {
    if (!threadRef) return;
    storeSetActiveTerminal(threadRef, terminalId);
    if (isActive) focusTerminal(threadRef, terminalId);
  };

  const handleCloseShell = async (terminalId: string) => {
    if (!threadRef || isTerminalCloseConfirmPending()) return;
    const tab = shellTabs.find((entry) => entry.id === terminalId);
    if (!tab || !(await confirmTerminalClose([tab.label]))) return;
    if (!readEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope)) return;
    const current = selectThreadTerminalUiState(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
      threadRef,
    );
    if (!current.terminalIds.includes(terminalId)) return;
    terminalActions.closeTerminalSession(terminalId, threadRef);
    storeCloseTerminal(threadRef, terminalId);
  };

  const handleClearTerminal = () => {
    if (!threadRef || !activeTerminalId || !canOperateTerminal) return;
    void clearTerminalCommand({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, terminalId: activeTerminalId },
    });
  };

  return (
    <div
      data-v2-panel-kind="terminal"
      data-terminal-owner="drawer"
      data-v2-panel-id={panel.id}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden"
    >
      <V2AuxPanelHeader
        kind="terminal"
        shellTabs={shellTabs}
        activeShellId={activeTerminalId}
        onSwitchShell={handleSwitchShell}
        onCloseShell={canOperateTerminal ? handleCloseShell : undefined}
        onNewShell={threadRef && cwd && canOperateTerminal ? handleNewShell : undefined}
        onClearTerminal={canOperateTerminal && activeTerminalId ? handleClearTerminal : undefined}
        diffViewMode="split"
        onToggleDiffViewMode={() => undefined}
        isDocked={isDocked}
        onToggleFloat={onToggleFloat}
        onPark={onPark}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {threadRef && project && cwd && activeTerminalId ? (
          <TerminalViewport
            advancedTypography={advancedTypography}
            threadRef={threadRef}
            threadId={threadRef.threadId}
            terminalId={activeTerminalId}
            terminalLabel={labelById.get(activeTerminalId) ?? gt("Terminal")}
            cwd={cwd}
            worktreePath={worktreePath}
            {...(runtimeEnv ? { runtimeEnv } : {})}
            {...(addTerminalContext ? { onAddTerminalContext: addTerminalContext } : {})}
            onSessionExited={() => {
              terminalActions.closeTerminalSession(activeTerminalId);
              storeCloseTerminal(threadRef, activeTerminalId);
            }}
            visible={isActive}
            keybindings={keybindings}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted-foreground">
            <p>
              <T>No active terminal shell in this thread yet.</T>
            </p>
            {threadRef && cwd && canOperateTerminal ? (
              <Button size="xs" variant="outline" onClick={handleNewShell}>
                <T>New shell</T>
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

const noWorkspaceMutation = Atom.make<string | null>(null);

// A dock can outlive its route. Subscribe to the owner and never request history for a reserved draft id.
function usePanelWorkspaceRevision(ref: ScopedThreadRef | null) {
  const thread = useQuietThreadShell(ref);
  const owner = thread ? ref : null;
  const status = useThreadStatus(owner);
  const mutationId = useAtomValue(
    owner ? environmentThreadDetails.workspaceMutationIdAtom(owner) : noWorkspaceMutation,
  );
  return useWorkspaceRevision({
    threadKey: owner ? scopedThreadKey(owner) : null,
    unloaded:
      owner !== null &&
      status !== "live" &&
      status !== "deleted" &&
      !threadRuntimeIsActive(thread?.runtime),
    mutationId,
  }).revision;
}

function V2DiffAuxPane({
  panel,
  target,
  isActive,
  isDocked,
  onToggleFloat,
  onPark,
}: {
  readonly panel: DockPanelDescriptor;
  readonly target: ThreadRouteTarget;
  readonly isActive: boolean;
  readonly isDocked: boolean;
  readonly onToggleFloat?: (() => void) | undefined;
  readonly onPark: () => void;
}) {
  const { composerDraftTarget, threadRef } = useResolvedThreadContext(target);
  const diffLayout = useClientSettings((settings) => settings.diffLayout);
  const diffViewMode: "split" | "unified" = diffLayout === "stacked" ? "unified" : "split";

  const boundThreadRef =
    panel.environmentId && panel.threadId
      ? scopeThreadRef(EnvironmentId.make(panel.environmentId), ThreadId.make(panel.threadId))
      : null;
  const effectiveThreadId =
    boundThreadRef?.threadId ??
    (panel.threadId ? ThreadId.make(panel.threadId) : (threadRef?.threadId ?? null));
  const boundFilePath = panel.targetId?.trim() || null;
  const boundToolDiff =
    panel.diffItemId && effectiveThreadId
      ? {
          threadId: effectiveThreadId,
          itemId: TurnItemId.make(panel.diffItemId),
          revision: panel.diffRevision ?? null,
          filePath: boundFilePath,
        }
      : null;
  const effectiveComposerDraftTarget = boundThreadRef ?? composerDraftTarget;
  const revision = usePanelWorkspaceRevision(boundThreadRef ?? threadRef);

  return (
    <div
      data-v2-panel-kind="diff"
      data-v2-panel-id={panel.id}
      data-v2-diff-thread-id={boundThreadRef?.threadId}
      data-v2-diff-file={boundFilePath ?? undefined}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden"
    >
      <V2AuxPanelHeader
        kind="diff"
        diffViewMode={diffViewMode}
        onToggleDiffViewMode={() =>
          updateClientSettings({
            diffLayout: diffViewMode === "split" ? "stacked" : "split",
          })
        }
        isDocked={isDocked}
        onToggleFloat={onToggleFloat}
        onPark={onPark}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {effectiveComposerDraftTarget ? (
          <DiffPanel
            mode="embedded"
            composerDraftTarget={effectiveComposerDraftTarget}
            boundThreadRef={boundThreadRef}
            boundToolDiff={boundToolDiff}
            boundFilePath={boundFilePath}
            workspaceMutationId={revision}
            visible={isActive}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
            <T>Open a thread to inspect workspace changes.</T>
          </div>
        )}
      </div>
    </div>
  );
}

function ProjectPreviewPanel({
  threadRef,
  project,
  visible,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly project: ReturnType<typeof useProject>;
  readonly visible: boolean;
}) {
  const configuredUrls = useEnvironmentSettings(threadRef.environmentId, (settings) =>
    project
      ? resolveProjectScripts(settings, project).flatMap((script) =>
          script.previewUrl ? [script.previewUrl] : [],
        )
      : [],
  );
  const onSendAnnotation = usePreviewAnnotationSender(threadRef);
  return (
    <PreviewPanel
      mode="inline"
      threadRef={threadRef}
      visible={visible}
      configuredUrls={configuredUrls}
      {...(onSendAnnotation ? { onSendAnnotation } : {})}
    />
  );
}

function V2PreviewAuxPane({
  panel,
  target,
  isActive,
  isDocked,
  onToggleFloat,
  onPark,
}: {
  readonly panel: DockPanelDescriptor;
  readonly target: ThreadRouteTarget;
  readonly isActive: boolean;
  readonly isDocked: boolean;
  readonly onToggleFloat?: (() => void) | undefined;
  readonly onPark: () => void;
}) {
  const { threadRef, project } = useResolvedThreadContext(resolveSessionPanelTarget(panel, target));
  const previewState = useThreadPreviewState(threadRef);
  const activeTabId = previewState.activeTabId;
  const activeSession = activeTabId ? previewState.sessions[activeTabId] : previewState.snapshot;
  const activeNavStatus = activeSession?.navStatus;
  const previewUrl = activeNavStatus && "url" in activeNavStatus ? activeNavStatus.url : undefined;

  return (
    <div
      data-v2-panel-kind="preview"
      data-v2-panel-id={panel.id}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden"
    >
      <V2AuxPanelHeader
        kind="preview"
        {...(previewUrl ? { previewUrl } : {})}
        onOpenExternal={(url) => {
          void ensureLocalApi()
            .shell.openExternal(url)
            .catch(() => undefined);
        }}
        diffViewMode="split"
        onToggleDiffViewMode={() => undefined}
        isDocked={isDocked}
        onToggleFloat={onToggleFloat}
        onPark={onPark}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {threadRef ? (
          <ProjectPreviewPanel threadRef={threadRef} project={project} visible={isActive} />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
            <T>Open a thread to launch an embedded preview.</T>
          </div>
        )}
      </div>
    </div>
  );
}

function V2FilesAuxPane({
  panel,
  target,
  isActive,
}: {
  readonly panel: DockPanelDescriptor;
  readonly target: ThreadRouteTarget;
  readonly isActive: boolean;
}) {
  const { threadRef, project, cwd, composerDraftTarget } = useResolvedThreadContext(target);
  const revision = usePanelWorkspaceRevision(threadRef);
  const owner =
    threadRef && panel.parentThreadId
      ? scopeThreadRef(threadRef.environmentId, ThreadId.make(panel.parentThreadId))
      : threadRef;
  const selected = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, owner).surfaces.find(
      (entry) => entry.id === panel.targetId,
    ),
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const serverConfig = useAtomValue(
    serverEnvironment.configValueAtom(threadRef?.environmentId ?? null),
  );
  const [pendingPath, setPendingPath] = useState<string | null>(null);

  if (!threadRef || !project || !cwd || !composerDraftTarget) {
    return (
      <div
        data-v2-panel-kind="files"
        data-v2-panel-id={panel.id}
        className="flex h-full min-h-0 flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground"
      >
        <T>Open a thread to browse project files.</T>
      </div>
    );
  }

  const openFile = (path: string) => useRightPanelStore.getState().openFile(threadRef, path);
  return (
    <div
      data-v2-files-thread-id={threadRef.threadId}
      data-v2-panel-kind="files"
      data-v2-panel-id={panel.id}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden"
    >
      {selected?.kind === "file" ||
      (selected?.kind === "files" && selected.folderTrail !== undefined) ? (
        <FilePreviewPanel
          environmentId={threadRef.environmentId}
          cwd={cwd}
          projectName={project.title}
          projectId={project.id}
          relativePath={selected.kind === "file" ? selected.relativePath : null}
          {...(selected.kind === "file" && selected.attachment
            ? { attachment: selected.attachment }
            : {})}
          threadRef={threadRef}
          composerDraftTarget={composerDraftTarget}
          keybindings={keybindings}
          availableEditors={serverConfig?.availableEditors ?? []}
          openInShortcutEnabled={isActive}
          revealLine={selected.kind === "file" ? selected.revealLine : null}
          revealRequestId={selected.kind === "file" ? selected.revealRequestId : 0}
          onOpenFile={openFile}
          onNavigateFolder={(path, trail, keepSource) => {
            useRightPanelStore
              .getState()
              .navigateFolder(threadRef, selected.id, path, trail, keepSource);
          }}
          folderTrail={selected.folderTrail}
          onPendingChange={(path, pending) =>
            setPendingPath((current) => (pending ? path : current === path ? null : current))
          }
          selectedFilePending={selected.kind === "file" && pendingPath === selected.relativePath}
          workspaceMutationId={revision}
        />
      ) : (
        <FileBrowserPanel
          environmentId={threadRef.environmentId}
          cwd={cwd}
          projectName={project.title}
          selectedPath={null}
          selectedPathRevealId={0}
          onOpenFile={openFile}
          workspaceMutationId={revision}
        />
      )}
    </div>
  );
}

function resolveSessionPanelTarget(
  panel: DockPanelDescriptor,
  fallbackTarget: ThreadRouteTarget,
): ThreadRouteTarget {
  if (panel.environmentId && panel.threadId) {
    return {
      kind: "server",
      threadRef: scopeThreadRef(
        EnvironmentId.make(panel.environmentId),
        ThreadId.make(panel.threadId),
      ),
    };
  }
  if (panel.draftId) {
    return {
      kind: "draft",
      draftId: DraftId.make(panel.draftId),
    };
  }
  return fallbackTarget;
}

function V2SessionPaneHost({
  panel,
  fallbackTarget,
  isActive,
}: {
  readonly panel: DockPanelDescriptor;
  readonly fallbackTarget: ThreadRouteTarget;
  readonly isActive: boolean;
}) {
  const sessionTarget = resolveSessionPanelTarget(panel, fallbackTarget);
  return (
    <div
      data-v2-panel-kind="session"
      data-v2-panel-id={panel.id}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <ThreadRouteView
        key={panel.id}
        target={sessionTarget}
        background={!isActive}
        embeddedInDockShell
      />
    </div>
  );
}

export function V2EqualCitizenPaneHost({
  panel,
  target,
  isActive = true,
  isFloating = false,
  onOpenPanel,
  onClosePanel,
  onToggleFloat,
}: {
  readonly panel: DockPanelDescriptor;
  readonly target: ThreadRouteTarget;
  readonly isActive?: boolean;
  readonly isFloating?: boolean;
  readonly onOpenPanel: (kind: Exclude<DockPanelKind, "workspace-main">) => void;
  readonly onClosePanel?: ((panelId: string) => void) | undefined;
  readonly onToggleFloat?: (() => void) | undefined;
}) {
  const messages = useMessages();
  const storeClosePanel = useWorkspaceLayoutStore((state) => state.closePanel);
  const parkPanel = () => {
    if (onClosePanel) onClosePanel(panel.id);
    else storeClosePanel(panel.id);
  };

  if (panel.kind === "settings") {
    return (
      <div
        data-v2-panel-kind="settings"
        data-v2-panel-id={panel.id}
        className="flex h-full min-h-0 w-full flex-col overflow-hidden"
      >
        <V2SettingsSurface mode="split" onClose={parkPanel} className="h-full min-h-0" />
      </div>
    );
  }

  if (panel.kind === "session") {
    if (
      panel.parentThreadId &&
      panel.environmentId &&
      panel.threadId &&
      panel.parentThreadId !== panel.threadId
    ) {
      return (
        <V2SideThreadPane
          key={panel.id}
          panelId={panel.id}
          parentRef={scopeThreadRef(
            EnvironmentId.make(panel.environmentId),
            ThreadId.make(panel.parentThreadId),
          )}
          threadId={ThreadId.make(panel.threadId)}
          isActive={isActive}
          onClose={parkPanel}
        />
      );
    }
    return <V2SessionPaneHost panel={panel} fallbackTarget={target} isActive={isActive} />;
  }

  if (panel.kind === "terminal") {
    return (
      <V2TerminalAuxPane
        panel={panel}
        target={target}
        isActive={isActive}
        isDocked={!isFloating}
        onToggleFloat={onToggleFloat}
        onPark={parkPanel}
      />
    );
  }

  if (panel.kind === "diff") {
    return (
      <V2DiffAuxPane
        panel={panel}
        target={target}
        isActive={isActive}
        isDocked={!isFloating}
        onToggleFloat={onToggleFloat}
        onPark={parkPanel}
      />
    );
  }

  if (panel.kind === "preview") {
    return (
      <V2PreviewAuxPane
        panel={panel}
        target={target}
        isActive={isActive}
        isDocked={!isFloating}
        onToggleFloat={onToggleFloat}
        onPark={parkPanel}
      />
    );
  }

  if (panel.kind === "files") {
    const session = resolveSessionPanelTarget(panel, target);
    const key = session.kind === "server" ? scopedThreadKey(session.threadRef) : session.draftId;
    return <V2FilesAuxPane key={key} panel={panel} target={session} isActive={isActive} />;
  }

  const title = panel.title ?? dockPanelDefaultTitle(panel.kind, messages);
  return (
    <div
      data-v2-panel-kind={panel.kind}
      data-v2-panel-id={panel.id}
      className="flex h-full min-h-0 flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <div className="flex size-10 items-center justify-center rounded-lg bg-muted/40 text-muted-foreground">
        <DockPanelKindIcon kind={panel.kind} className="size-5" />
      </div>
      <div className="flex max-w-xs flex-col gap-1">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
      </div>
      <Button size="xs" variant="outline" onClick={() => onOpenPanel("session-directory")}>
        <T>Open session directory</T>
      </Button>
    </div>
  );
}
