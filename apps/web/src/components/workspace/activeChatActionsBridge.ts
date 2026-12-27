import { scopedThreadKey } from "@raylane/client-runtime/environment";
import type { ScopedThreadRef } from "@raylane/contracts";
import { createContext } from "react";
import { create } from "zustand";
import type { TerminalContextSelection } from "~/lib/terminalContext";

export type QuickRightPanelSurfaceAction = "diff" | "files" | "pull-requests";

export interface ActiveChatPanelHandlers {
  readonly toggleDiff: () => boolean;
  readonly toggleFiles: () => boolean;
  readonly togglePullRequests: () => boolean;
}

interface ActiveChatTerminalActions {
  readonly toggle: () => boolean;
  readonly addContext: ((selection: TerminalContextSelection) => void) | undefined;
}

const useTerminalActions = create<ReadonlyMap<string, ActiveChatTerminalActions>>(() => new Map());
const panelHandlersByThreadKey = new Map<string, ActiveChatPanelHandlers>();

/**
 * Measured width (in CSS px) of the Dockview `workspace-main` pane when chat is mounted inside
 * `WorkspaceDockShell`. Null outside the dock shell so `useMediaQuery` falls back to window width.
 */
export const DockMainPaneWidthContext = createContext<number | null>(null);

export function registerActiveChatTerminalActions(
  threadRef: ScopedThreadRef,
  actions: ActiveChatTerminalActions,
): () => void {
  const key = scopedThreadKey(threadRef);
  useTerminalActions.setState((current) => new Map(current).set(key, actions), true);
  return () => {
    const current = useTerminalActions.getState();
    if (current.get(key) !== actions) return;
    const next = new Map(current);
    next.delete(key);
    useTerminalActions.setState(next, true);
  };
}

export function invokeActiveChatTerminalToggle(threadRef: ScopedThreadRef): boolean {
  const actions = useTerminalActions.getState().get(scopedThreadKey(threadRef));
  return actions?.toggle() ?? false;
}

/** A terminal can outlive its composer. Never send a selection to another open conversation. */
export function useTerminalContextTarget(threadRef: ScopedThreadRef | null) {
  return useTerminalActions((current) =>
    threadRef ? current.get(scopedThreadKey(threadRef))?.addContext : undefined,
  );
}

export function registerActiveChatPanelHandlers(
  threadRef: ScopedThreadRef,
  handlers: ActiveChatPanelHandlers,
): () => void {
  const key = scopedThreadKey(threadRef);
  panelHandlersByThreadKey.set(key, handlers);
  return () => {
    if (panelHandlersByThreadKey.get(key) === handlers) {
      panelHandlersByThreadKey.delete(key);
    }
  };
}

export function invokeActiveChatPanelAction(
  threadRef: ScopedThreadRef,
  kind: QuickRightPanelSurfaceAction,
): boolean {
  const handlers = panelHandlersByThreadKey.get(scopedThreadKey(threadRef));
  if (!handlers) return false;
  switch (kind) {
    case "diff":
      return handlers.toggleDiff();
    case "files":
      return handlers.toggleFiles();
    case "pull-requests":
      return handlers.togglePullRequests();
  }
}
