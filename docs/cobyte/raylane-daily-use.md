# Raylane daily development · Phase 1

This audit covers the standalone Client UI. It uses the existing Server protocol, provider configuration and collaboration templates.

## Workspace audit

| Area                | Result                               | Entry point or behavior                                                                                                                                                                                   |
| ------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Projects            | Restored                             | Add a project from the sidebar footer. Right-click a project to copy its path or open Project settings, where removal requires confirmation. Select a session under another project to switch workspaces. |
| Sessions            | Restored                             | Right-click a session to rename, pin, unpin, copy its checkout path, archive or delete. The action targets that row even when another session is active. Restore archived sessions from Settings.         |
| Git and linked work | Restored links, retained branch menu | Open a linked issue or pull request from its session row. In Focus, open the session menu and select the branch for checkout and change actions. Drafts have no branch menu.                              |
| Files and terminal  | Restored                             | Open Files or Changes from the right panel menu when available. The terminal toggle moves into that menu on compact headers.                                                                              |
| Layout              | Restored                             | Use Quick Commands & Dock in the session menu to show tools and Focus to hide them. Narrow windows use the session drawer. Switching layouts preserves the saved split tree.                              |
| Conversation        | Fixed                                | Main and side composers keep separate drafts. Side Chat takes focus when opened or switched and leaves the main composer alone while typing. Long messages fold based on rendered height.                 |
| Child sessions      | Fixed                                | Child links use the existing side-thread gestures. Approvals outside the visible tray remain actionable, including in embedded sessions and other environments.                                           |
| Commands            | Fixed                                | Expand a command for details. Stop generation interrupts a turn. Stop · Background work affects the pending group. Individual rows have no process termination action.                                    |
| Model and usage     | Retained                             | Keep the model picker, context controls, timing strip and quota rings. Narrow windows use the composer quota display when the desktop status bar is absent.                                               |

## Scope and verification

The compact default, disabled message-click rewind and existing auto-collaboration behavior remain in place. Migration of the newer collaboration logic from develop is deferred.

Chromium tests exercise the workspace and chat flows with test environments. The Raylane tray test checks deduplication and stop scope. The approval tests cover retry and identical thread IDs across environments. Live provider calls, long-running multi-provider sessions and Server upgrades are outside this phase.
