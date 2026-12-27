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

## Phase 2 · Stability

The task tray uses the command start time and a shared deadline subscription. A command already running for at least a minute appears on reconnect. Expanding a command affects only its own thread. If a focused child leaves the active list, the tray falls back to a child awaiting approval or the first active child. Explicitly collapsing all children still works.

Only the last 128 threads with changed tray preferences retain those choices in memory. Eviction resets the presentation only. Tasks, drafts, approval requests and history are independent of this limit.

The timeline shares layout records between branch transitions. Parallel children beyond the three visible rails share the outer rail and retain their individual fork and merge markers.

### Regression coverage

- The Chromium project-switch test opens a 500-turn conversation and a second project, checks that fewer than 100 timeline rows are mounted at the tail, and checks both drafts across repeated switches.
- The tray tests simulate eight idle hours, a newly started command, an overdue command on reconnect, repeated command IDs and eviction of old UI choices.
- The timeline graph test exercises 10,000 messages with six concurrent children. The chat retention test checks that old projections can be garbage collected after switching threads.
- Connection and recovery tests exercise dropped connections, silent sockets, history synchronization and restart recovery with isolated fixtures. They do not restart the installed Server or establish real-provider uptime.

## Client workspace and the HTML reference

Use the [workspace demo](raylane-workspace-demo.zh-CN.html) to compare the interaction paths below. The client uses live session data. The demo uses sample data.

- In the sidebar, switch between **Projects** and **Recent**. Recent orders active sessions by activity across projects. Pinned and settled sessions keep their own sections. Expand **Needs attention** or **Running** to reach tasks even in a hidden project. Each session has one position in the keyboard navigation order.
- Select **Filter** to capture a time boundary. The boundary stays fixed until another selection. Today starts at local midnight and the week starts on Monday. Pinned sessions, pending requests and running work stay available. Right-click a project or session to hide it. Search includes hidden sessions. Use **Hidden** for individual restores or **Restore all** to clear the filter and hidden entries. These choices last for the current sidebar mount.
- Collapse the task tray to browse short task titles. Scroll or use the arrow keys, Home and End. Selecting a task opens the corresponding child or command. The stop action still targets the pending group.
- Switching or closing a child card keeps unsent text in this client window. The tray and history use the same draft for the same child and environment. The main composer keeps its own text. A failed send leaves the draft available for retry. Open the child in the side panel for the full conversation. Provider-owned nested agents have no reply field.

The browser tests cover these interactions with fixtures. They do not establish installed desktop behavior, cross-device persistence, provider availability or full visual parity. Separate checks remain for the unified read-only question flow, the status bar compression controls and the assistant automation views.
