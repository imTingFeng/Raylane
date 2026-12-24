# Client, server and lifecycle boundaries

## Decision

Retain Electron for the Windows and macOS desktop. Maintain one React/Vite client with Web as a supported remote entry point. Keep projects, threads, agents, terminals, persistence and permissions in the existing Node/Effect server. Continue to ship the local backend with the desktop. The same client can use an independent server through the existing HTTP and WebSocket APIs.

A Mac connecting to a Windows host needs only a supported browser and a paired connection. The host must be online. No new macOS build or local service is required for this use case. Keep native macOS controls and per-architecture packaging. Verify the Apple Silicon application on macOS before claiming parity.

## Discovery and authentication

Keep one atomic writer for `server-runtime.json` inside the active state directory. Keep version 1, `origin`, `ownerId`, `serviceManaged` and the optional single-origin development URL. Add environment ID, protocol version and launcher mode from the same environment descriptor served over HTTP. Preserve the owner-checked cleanup and exit code 78. The discovery file contains no credentials.

The optional mode is `standalone`, `service` or `desktop-managed`. A remote connection describes the transport, not a fourth launcher. Old servers may omit mode. Respect the negotiated orchestration protocol. A future minimum V2 version is optional metadata. Do not invent a version floor or send mutations before compatibility checks pass.

For automatic local discovery, require a held ownership lock, live PID, valid record, host environment ID and matching loopback descriptor. Ignore the recorded origin for desktop probes and prohibit redirects. A known independent host uses the existing saved environment and authentication flow. A new host needs explicit pairing. Incomplete or conflicting identities keep the existing ownership error. Never take over a process based on PID or port.

## Ownership and exit

- With the local environment disabled, skip discovery, process recovery and local launch. Use saved connections.
- For an independent server, suppress the local backend for that session only. Do not modify the user's preferred local mode. Desktop shutdown, crash recovery, updates and settings changes must never stop that server.
- For a normal desktop launch, preserve existing child supervision, telemetry control pipes, recovery and shutdown. Closing a window and quitting the application remain different actions.
- A Windows native host can opt into background operation. Changing the launch type requires a confirmed restart with a warning for active tasks. Do not install a system service or enable autostart. Keep WSL and macOS on their existing launch paths.
- A background launch must have a private bootstrap channel, encrypted local credentials, a verified readiness proof and a graceful stop path. It must survive ordinary client exit and reconnect on relaunch. Do not keep inherited renderer or terminal pipes open. Desktop-bound browser integration and client-driven update signals require a live control channel. Preserve normal server capabilities when a channel is absent.
- Explicitly turning off background mode, disabling the local environment, changing backend configuration or installing a desktop update may require restarting the desktop-owned backend. Explain those effects. Do not promise uninterrupted upgrades of a bundled runtime.

## Client boundaries

V2 views consume plain workspace data, pairing actions and optional window controls. Host adapters handle platform detection, native title bars, Electron IPC and Web fallbacks. Reuse `packages/client-runtime` for the catalog, auth, synchronization, compatibility and reconnect logic. Keep the adapter and the authenticated router in the existing Vite workspace. The client build has independent assets and no development proxy. No imports of Electron, Node filesystem APIs or server internals from V2 views.

## Rollout and rollback

Keep foreground mode as the desktop default. Verify ownership, stop and reattach in isolated temporary homes. Check the shared workspace with and without a desktop bridge. Exercise the actual client, server and replay provider in a separate pairing test. Disable background mode through the same settings surface to return to foreground hosting. Use the existing `raylane serve`, `raylane service` and `raylane status` commands for independently managed hosts. Keep service installation explicit.

## Independent artifacts and active workspace

Build the client, server runtime and Electron shell as independent targets. An explicit distribution target may combine them for the current single-installer or hosted CLI use case. A standalone Web client can pair through the normal catalog without requiring a same-origin server. A client-only desktop loads its own assets with local execution disabled for that launch. It must never bootstrap, recover or shut down a server. Preserve the user's stored preference for the regular desktop. Keep the standalone catalog, client settings and Chromium profile together under `$RAYLANE_HOME/client`. This pairs the encryption key with the saved sessions and allows a development client to run beside the installed app. Use the existing catalog implementation. Do not migrate another profile into it.

The shipping V2 workspace uses the same authenticated router, connection runtime, scoped entities and commands as the full application. Reuse the existing V2 directory, timeline, composer and host panels. Keep one logical thread per environment and thread ID, and retain draft identities across promotion. Remove local-only sending and implicit demo selection from user-facing routes. Use actual loading, no-project, offline and retry states. Never write provider messages into React state as a substitute for a command.

Keep [subtask semantics](../../../docs/plans/unified-subtasks-and-hierarchical-coordination.md) intact. A side chat, delegated subtask and provider-native child have distinct capabilities. A progress report does not settle a delegation. Completion may notify the parent once, and a paused queue stays paused. Later manual conversations require an explicit hand-back.

### Optional external sessions

Keep this optional and off by default. Today the [scanner](../../../apps/server/src/project/AgentSessionScanner.ts) groups transcripts by project. The [RPC contracts](../../../packages/contracts/src/agentSessions.ts) return project counts and import a project's recent sessions. The [importer](../../../apps/server/src/project/AgentSessionImporter.ts) preserves the provider instance and native ID. It refuses to replace continued threads and checks the project and stored transcript. Repeating that bulk import on focus would be expensive and would miss edits to sessions already continued in Raylane.

For an initial Codex integration, keep discovery, refresh and resume separate.

1. Enable discovery per project and provider instance on the server. When the project becomes active, fetch a bounded page of metadata from `thread/list` for the selected checkout. Include known worktrees explicitly. Coalesce refreshes and offer a manual refresh. Show new or changed external sessions without copying full transcripts into the workspace.
2. Match the host, provider instance and native thread ID to existing bindings, including threads originally started in Raylane. Titles and file paths cannot establish identity. When a row is opened, read the missing turns and items in pages with `thread/turns/list` and `thread/items/list` where supported. Reconcile stable IDs before adding missing history. On divergent history, a moved project or an external turn still in progress, leave the local conversation intact and offer a read-only view.
3. Check permissions, current activity and native resume support again at send time. Use the [Codex adapter](../../../apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts) to resume the same thread. A missing session or failed resume needs a visible explanation and an explicit choice to start a new conversation. Never silently switch context.

Keep other drivers capability-based. For example, the current importer treats Antigravity transcripts as snapshots, Pi uses the session file path to resume, and an ACP instance must support session loading or resume. A remote browser must not read provider files directly. Verify each driver with isolated fixtures for duplicates, overlapping writes, interrupted refresh and native continuation before enabling discovery. No automatic scan or import is enabled by this change.
