import {
  scopedProjectKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@raylane/client-runtime/environment";
import {
  createSessionDockPanel,
  type DockPanelDescriptor,
} from "@raylane/client-runtime/state/workspace-layout";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  ProjectId,
  ThreadId,
} from "@raylane/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { readLastUsedProjectKey, resolveDefaultProjectRef } from "~/hooks/useHandleNewThread";
import { newDraftId, newThreadId } from "~/lib/utils";
import { executeV2SideChatClose } from "~/lib/v2SideChatLifecycle";
import { useRightPanelStore } from "~/rightPanelStore";
import { readProjects, readThreadShell } from "~/state/entities";
import { readEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams, type ThreadRouteTarget } from "~/threadRoutes";
import { DEFAULT_RUNTIME_MODE } from "~/types";
import { useUiStateStore } from "~/uiStateStore";
import { useWorkspaceLayoutStore } from "./workspaceLayoutStore";

/** Closing a side chat may restore its parent, discard an unused thread, or open a fresh draft. */
export function useDockPanelClose(target: ThreadRouteTarget) {
  const gt = useGT();
  const router = useRouter();
  const deleteThreadCommand = useAtomCommand(threadEnvironment.delete, { reportFailure: false });

  const createAddressableFallbackDraftPanel = (
    preferredEnvironmentId: EnvironmentId | null,
    preferredProjectId: ProjectId | null,
  ): DockPanelDescriptor => {
    const projects = readProjects();
    const targetShell = target.kind === "server" ? readThreadShell(target.threadRef) : null;
    const targetDraftSession =
      target.kind === "draft"
        ? useComposerDraftStore.getState().getDraftSession(target.draftId)
        : null;
    const fallbackProjectRef =
      (preferredEnvironmentId && preferredProjectId
        ? scopeProjectRef(preferredEnvironmentId, preferredProjectId)
        : null) ??
      (targetShell ? scopeProjectRef(targetShell.environmentId, targetShell.projectId) : null) ??
      (targetDraftSession
        ? scopeProjectRef(targetDraftSession.environmentId, targetDraftSession.projectId)
        : null) ??
      resolveDefaultProjectRef(
        projects,
        useUiStateStore.getState().projectOrder,
        readLastUsedProjectKey(),
      ) ??
      (projects[0] ? scopeProjectRef(projects[0].environmentId, projects[0].id) : null) ??
      scopeProjectRef(
        preferredEnvironmentId ?? EnvironmentId.make(PRIMARY_LOCAL_ENVIRONMENT_ID),
        ProjectId.make("default"),
      );

    const draftId = newDraftId();
    const draftThreadId = newThreadId();
    const draftStore = useComposerDraftStore.getState();
    draftStore.setLogicalProjectDraftThreadId(
      scopedProjectKey(fallbackProjectRef),
      fallbackProjectRef,
      draftId,
      {
        threadId: draftThreadId,
        createdAt: new Date().toISOString(),
        branch: null,
        worktreePath: null,
        envMode: "local",
        startFromOrigin: false,
        runtimeMode: DEFAULT_RUNTIME_MODE,
      },
    );
    draftStore.applyStickyState(draftId);
    return createSessionDockPanel({
      draftId,
      environmentId: fallbackProjectRef.environmentId,
      title: gt("New Session"),
    });
  };

  const closeSideChatPanel = (panelId: string, panel: DockPanelDescriptor) => {
    const envId = panel.environmentId ? EnvironmentId.make(panel.environmentId) : null;
    const threadId = panel.threadId ? ThreadId.make(panel.threadId) : null;
    const parentThreadId = panel.parentThreadId ? ThreadId.make(panel.parentThreadId) : null;
    const shell = envId && threadId ? readThreadShell(scopeThreadRef(envId, threadId)) : null;
    const parentThreadExists =
      envId && parentThreadId
        ? readThreadShell(scopeThreadRef(envId, parentThreadId)) !== null
        : undefined;
    const canOperateOrchestration =
      envId !== null && readEnvironmentScope(envId, AuthOrchestrationOperateScope);
    const hasMessagesOrRuns =
      shell !== null &&
      (shell.latestUserMessageAt !== null ||
        (shell.runtime !== null && shell.runtime.status !== "idle"));

    if (envId && parentThreadId && threadId) {
      useRightPanelStore
        .getState()
        .closeSurface(scopeThreadRef(envId, parentThreadId), "thread:" + threadId);
    }
    void executeV2SideChatClose(
      {
        panelId,
        layout: useWorkspaceLayoutStore.getState().layout,
        environmentId: panel.environmentId,
        threadId: panel.threadId,
        parentThreadId: panel.parentThreadId,
        isSideChat: shell?.lineage.sideChat ?? Boolean(panel.isSideChat),
        canOperateOrchestration,
        hasMessagesOrRuns,
        parentThreadExists,
        createFallbackDraftPanel: () =>
          createAddressableFallbackDraftPanel(envId, shell?.projectId ?? null),
      },
      {
        applyLayout: (nextLayout) => useWorkspaceLayoutStore.setState({ layout: nextLayout }),
        onNavigateToRestoredTarget: (restored) => {
          if (restored.kind === "parent") {
            void router.navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(
                scopeThreadRef(
                  EnvironmentId.make(restored.environmentId),
                  ThreadId.make(restored.threadId),
                ),
              ),
              replace: true,
            });
            return;
          }
          void router.navigate({
            to: "/draft/$draftId",
            params: { draftId: restored.draftId },
            replace: true,
          });
        },
        discardLocalDraft: () => {
          if (panel.draftId) {
            useComposerDraftStore.getState().clearDraftThread(DraftId.make(panel.draftId));
          }
        },
        deleteThread: async (request) => {
          await deleteThreadCommand({
            environmentId: EnvironmentId.make(request.environmentId),
            input: {
              threadId: ThreadId.make(request.input.threadId),
              onlyIfUnused: request.input.onlyIfUnused,
            },
          });
        },
      },
    );
  };

  return { closeSideChatPanel };
}
