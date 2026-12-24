import { scopedThreadKey, scopeThreadRef } from "@raylane/client-runtime/environment";
import { sideThreadKindOf } from "@raylane/client-runtime/side-thread";
import { formatSubagentDisplayTitle } from "@raylane/client-runtime/state/subagent-display";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type ThreadId,
} from "@raylane/contracts";
import { threadContextRecord } from "@raylane/shared/composerContextReferences";
import { T, useGT } from "gt-react";
import { Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { ComposerHandleContext } from "~/composerHandleContext";
import { useClientSettings } from "~/hooks/useSettings";
import { releaseComposerDraftUploads } from "~/lib/composerDraftUploads";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { useWorkspaceLayoutStore } from "../../workspace/workspaceLayoutStore";
import { readLocalApi } from "~/localApi";
import { hostRightPanel, rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadProjection, useQuietThreadShell } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { useEnvironmentShellStatus } from "~/state/shell";
import { threadEnvironment, useEnvironmentThread } from "~/state/threads";
import { isThreadRouteSnapshotAuthoritative, resolveThreadRouteRenderState } from "~/threadRoutes";
import { useOpenThreadFamily } from "~/hooks/useOpenThreadFamily";
import { useAtomCommand } from "~/state/use-atom-command";
import ChatView from "../../ChatView";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { BackgroundThreadContext, HiddenThreadContext } from "../backgroundThread";
import { closeThreadFind, useThreadFindStore } from "../threadFindStore";

/**
 * A side chat or a subagent as a tab: the thread's own chat, which decides its bottom, the
 * composer or the read-only bar, as it does on the main screen. The tab names it and closes it,
 * so only a side chat, which has actions of its own, gets a header.
 */
export default function V2SideThreadPane(props: {
  /** The thread whose panel shows the tab. */
  readonly parentRef: ScopedThreadRef;
  readonly panelId: string;
  readonly threadId: ThreadId;
  readonly isActive: boolean;
  readonly onClose: () => void;
}) {
  const { threadId, panelId, isActive } = props;
  const { environmentId, threadId: hostThreadId } = props.parentRef;
  const parentRef = scopeThreadRef(environmentId, hostThreadId);
  const gt = useGT();
  const threadRef = scopeThreadRef(parentRef.environmentId, threadId);
  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- registers the parent panel as host in the panel store, and closes this side chat's find with its pane
  useEffect(() => {
    const ref = scopeThreadRef(environmentId, threadId);
    const unhost = hostRightPanel(ref, scopeThreadRef(environmentId, hostThreadId));
    return () => {
      unhost();
      // Crossing the sheet breakpoint remounts the pane in the same commit, which re-hosts it.
      queueMicrotask(() => {
        if (
          rightPanelHostRef(ref) === ref &&
          useThreadFindStore.getState().threadKey === scopedThreadKey(ref)
        )
          closeThreadFind();
      });
    };
  }, [environmentId, hostThreadId, threadId]);
  const shell = useQuietThreadShell(threadRef);
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(parentRef.environmentId),
  );
  // The shell can leave an idle subagent out, so its own detail says whether it still exists.
  const unlistedDetail = useEnvironmentThread(
    shell === null ? parentRef.environmentId : null,
    shell === null ? threadId : null,
  );
  useOpenThreadFamily(threadRef, bootstrapComplete && shell === null);
  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete,
    serverThreadExists: shell !== null,
    serverThreadDeleted: shell?.deletedAt != null,
    unlistedThreadDetail: unlistedDetail,
    draftThreadExists: false,
  });
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const thread = shell ?? projection?.thread ?? null;
  // A tab opens for side chats and subagents only, so an unloaded one is still one of them.
  const kind = sideThreadKindOf(thread) ?? "subagent";
  const isSideChat = kind === "side-chat";
  const canOperate = useEnvironmentScope(parentRef.environmentId, AuthOrchestrationOperateScope);
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const [deleting, setDeleting] = useState(false);
  // Closing an unused side chat deletes it, which would leave the link unreadable.
  const canAddToChat = shell !== null && shell.latestUserMessageAt !== null;
  const addToChat = () => {
    if (!canAddToChat) return;
    useComposerDraftStore
      .getState()
      .addThreadContexts(parentRef, [threadContextRecord(threadRef, shell.title)], {
        insertAtCaret: false,
      });
  };

  const deleteSideChat = async () => {
    if (!canOperate || shell === null || deleting) return;
    if (confirmThreadDelete) {
      const api = readLocalApi();
      if (!api) return;
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(
          [
            gt('Delete side chat "{title}"?', { title: shell.title }),
            gt("This permanently clears its conversation history."),
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setDeleting(true);
    const result = await deleteThread({
      environmentId: parentRef.environmentId,
      input: { threadId },
    });
    setDeleting(false);
    if (result._tag === "Success") {
      releaseComposerDraftUploads(threadRef);
      useComposerDraftStore.getState().clearDraftThread(threadRef);
      useRightPanelStore.getState().closeSurface(parentRef, "thread:" + threadId);
      const dock = useWorkspaceLayoutStore.getState();
      const floating = dock.layout.floats.find((group) =>
        group.tabs.some((tab) => tab.id === panelId),
      );
      if (floating) dock.closeFloatingPanel(floating.id, panelId);
      else dock.closePanel(panelId);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not delete the side chat"),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
    }
  };

  const title =
    thread === null
      ? isSideChat
        ? gt("Side chat")
        : gt("Subagent")
      : isSideChat
        ? thread.title
        : formatSubagentDisplayTitle(thread.title);

  const loaded = thread !== null;
  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- replayed and off-shell children acquire their label after their family arrives
  useEffect(() => {
    if (!loaded) return;
    useWorkspaceLayoutStore.setState((state) => {
      const { layout } = state;
      const panel = layout.panels[panelId];
      if (!panel || (panel.title === title && panel.isSideChat === isSideChat)) return state;
      return {
        layout: {
          ...layout,
          panels: { ...layout.panels, [panelId]: { ...panel, title, isSideChat } },
        },
      };
    });
  }, [panelId, title, isSideChat, loaded]);

  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- selecting a dock tab transfers focus to its own composer
  useEffect(() => {
    if (!isActive || !isSideChat) return;
    useRightPanelStore
      .getState()
      .activateSurface(scopeThreadRef(environmentId, hostThreadId), "thread:" + threadId);
    requestWorkspaceFocus({
      area: "panel",
      selector:
        '[data-side-chat-pane="' +
        CSS.escape(threadId) +
        '"] [data-workspace-area="composer"] [contenteditable="true"]',
    });
  }, [isActive, isSideChat, environmentId, hostThreadId, threadId]);

  return (
    <div
      data-v2-panel-kind="session"
      data-v2-panel-id={panelId}
      data-workspace-area="panel"
      inert={!isActive}
      data-side-chat-pane={threadId}
      data-testid="side-thread-pane"
      className="flex h-full min-h-0 flex-col"
    >
      {isSideChat ? (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-3">
          <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{title}</h2>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  aria-disabled={!canAddToChat || undefined}
                  onClick={addToChat}
                >
                  <T>Add to chat</T>
                </Button>
              }
            />
            <TooltipPopup side="bottom">
              {canAddToChat
                ? gt("Adds this side chat to the main thread's next message.")
                : gt("Available after the first message.")}
            </TooltipPopup>
          </Tooltip>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt("Delete side chat")}
            disabled={!canOperate || shell === null || deleting}
            onClick={() => void deleteSideChat()}
          >
            <Trash2Icon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt("Close side chat")}
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      {renderState === "missing" ? (
        <p className="p-3 text-xs text-muted-foreground">
          {isSideChat ? (
            <T>This side chat was deleted.</T>
          ) : (
            <T>This thread is no longer available.</T>
          )}
        </p>
      ) : renderState === "loading" && thread === null ? null : (
        <BackgroundThreadContext value>
          <HiddenThreadContext value={!isActive}>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={parentRef.environmentId}
                threadId={threadId}
                routeKind="server"
                embedded={{ hostRef: parentRef }}
              />
            </ComposerHandleContext>
          </HiddenThreadContext>
        </BackgroundThreadContext>
      )}
    </div>
  );
}
