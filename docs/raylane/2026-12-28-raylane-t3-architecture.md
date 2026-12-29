# Raylane clients, Raylane Server and the official T3 Server

[简体中文](./2026-12-28-raylane-t3-architecture.zh-CN.md) · [Documentation index](./README.md) · 2026-12-28 · Option D approved · Cutover pending

**Option D combines a shared API with specialized channels.** Raylane translates common workflows such as chat, tasks and approvals. Terminals, attachments and browser previews can use separate channels where the protocol permits.

Raylane owns the cross-device workspace, task coordination and device connections. An independently running, tested stable release of T3 Server drives the AI tools. Choose technologies for their future costs and benefits, regardless of how much work went into the current implementation.

This decision supersedes earlier recommendations for the next clients, server rewrites and upstream integration. Existing installations, code, [repository rules](../../AGENTS.md) and historical acceptance records remain in effect. This record authorizes no migration, writes to live data or release.

## Two connections with different responsibilities

```text
Windows / macOS / Web / Raylane iOS
                │  ① Raylane API
                ▼
         Raylane Server ───── Raylane data
                │  ② T3 adapter on the same host
                ▼
T3 clients ──► T3 Server ──► AI tools, project files and terminals
```

The execution host can run both services independently. Remote computers and phones need only a client. Closing the workspace window should leave background work running while the host remains available. **Official desktop, web and iOS clients can connect directly to T3** using its own access methods. Raylane approvals, audit records and device policies cover only operations that pass through Raylane.

### ① Clients to Raylane Server

Clients share a versioned Raylane API. The server translates requests and events by feature to contain T3 protocol changes. Two kinds of direct connection have different permission boundaries.

- **Direct network access to Raylane** uses loopback, a LAN or a peer connection. Raylane still applies its permissions and auditing.
- **Direct access to T3** selects the official endpoint. A Raylane client may offer this as an explicit mode and show which enhancements are unavailable. A service outage or permission denial must never trigger an automatic retry through a different endpoint.

| Feature                                                  | Transport and behavior                                                                                                                                                                                                                                          |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Projects, threads, tasks, messages and approvals         | Fetch lists and snapshots over HTTP(S). Carry live events, interaction and cancellation over WebSocket. Report available capabilities. After reconnecting, reconcile tasks and approval outcomes before retrying to avoid duplicate actions.                    |
| Terminals, attachments, browser previews and large diffs | Separate or throttle traffic where the protocol permits. Keep cancellation and approvals responsive. Pass a stream through only if it supports independent authorization, recovery and transport. The adapter still handles messages that share a T3 WebSocket. |
| Remote access                                            | Prefer loopback or a reachable LAN. Across networks, try WebRTC peer connectivity and fall back to an encrypted relay. Signaling and relay services can run separately. Preserve identity and permissions across network changes.                               |
| Desktop integration                                      | Reserve IPC for windows, tray controls, screenshots, shortcuts, secure credential storage and local service management. Routine work must remain available without the desktop process.                                                                         |

When a phone receives an approval notification, it first checks the current state on the host. If the desktop already handled the request, the phone shows the result. Otherwise an authorized user can submit one decision. T3 model approvals and high-risk Raylane host approvals remain separate. Actions restricted to the local main session stay unavailable to remote clients.

### ② Raylane Server to the official T3 Server

Start with a TypeScript adapter inside Raylane Server to keep upstream compatibility work in one place. A third resident process is unnecessary for the initial design. Run T3 independently with [`t3 serve`](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/cli.md) or the [official background service](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/background-service.md).

| Integration                                                                                              | Scope and limits                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [MCP and events](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/outside-agents.md)           | Within the grant, query projects, start tasks, send messages, wait for results and subscribe to milestones. Receiving an approval event confers no approval authority. External callers cannot invoke delegation tools reserved for agents inside T3 threads.                                                    |
| CLI                                                                                                      | Handle versions, startup, status checks and occasional automation. Use persistent connections for continuous output.                                                                                                                                                                                             |
| [HTTP and WebSocket RPC](https://github.com/pingdotgg/t3code/blob/v0.1.18/packages/contracts/src/rpc.ts) | Supply the remaining thread, approval, terminal, file, Git and preview features. Handle [client authentication](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/internals/04_environment-auth.md), protocol versions, event replay and snapshot recovery. MCP credentials cannot replace a client session. |

T3 owns threads, AI execution, terminals and Git state. Raylane keeps device records, task links, commander workflows, collaboration roles, long-term memory and its own audit records in a separate SQLite database. Correlate records by environment and thread identifiers. The two services must never write to the same database. External bot channels such as QQ are deferred.

## Platform choices

| Target         | Initial choice                                       | Trade-offs and checks                                                                                                                                                                                                                                                                                     |
| -------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows        | Tauri 2 + React + TypeScript                         | Use WebView2. Check Chinese input, shortcuts, drag and drop, terminal interaction and window management.                                                                                                                                                                                                  |
| macOS          | Tauri 2 + React + TypeScript                         | Share the Windows workspace UI using WKWebView. Check menus, Command shortcuts, screen capture permissions and preview behavior separately.                                                                                                                                                               |
| Web            | React + TypeScript + Vite with PWA support           | Share the desktop UI while supporting pairing, reconnection and recovery in a standalone browser without desktop IPC.                                                                                                                                                                                     |
| iOS            | Official app for T3 and Raylane PWA for enhancements | Prefer SwiftUI for a dedicated app once mobile coordination, notifications or system integration justify it. Keep tasks on the host and resync on resume. The official app requires T3 Connect for [background push](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/mobile-notifications.md). |
| Raylane Server | Node.js + TypeScript                                 | Keep protocol maintenance manageable. Measure workload before moving P2P, tunnels or other resource-sensitive components to Rust.                                                                                                                                                                         |

Scope covers Windows, macOS, web and iOS. The desktop shell and server language can change independently. Tauri reduces the browser components distributed with the app. Memory use and responsiveness still need measurement. If engine differences become a blocker, consider Electron or the [official custom frontend](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/custom-frontends.md). Go, Wails and Pion remain alternatives if remote networking becomes the priority. Defer a full Rust rewrite.

## Why translate by feature

| Approach                                      | Benefit                                                                   | Maintenance cost                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A · Each client connects to both services     | Short path for ordinary work and independent use of T3                    | Each client handles authentication, recovery and the T3 protocol.                       |
| B · Transparent forwarding                    | One network entry point for P2P access                                    | Clients still interpret T3 messages.                                                    |
| C · Translate everything into the Raylane API | Strongest isolation from T3 versions                                      | Every feature needs coverage, including high-volume terminal, file and preview traffic. |
| **D · Translate by feature (selected)**       | Centralize common workflows and separate specialized traffic where useful | Check compatibility for each specialized component that retains the T3 protocol.        |

## Evidence and remaining checks

The isolated test on 2026-12-28 used Raylane `c711bf54` on Windows x64, Web V2 and an offline ACP test agent. One upgrade from [v0.1.17](https://github.com/pingdotgg/t3code/releases/tag/v0.1.17) to [v0.1.18](https://github.com/pingdotgg/t3code/releases/tag/v0.1.18) used the same two mappings.

- **Core web flows worked with two mappings.** A same-origin proxy alone left the UI connecting. Translating discovery and the protocol header enabled pairing, streamed replies, cancellation, standard approvals, images, reconnection, terminal use and Git diffs. The test agent continued an existing thread after upgrading a copy of the data.
- **Compatibility gaps remain.** Raylane plugins, shared worktree approvals, external tunnels and some usage fields were unavailable. Stop unsupported subscriptions and show unavailable features explicitly. Never report an unverified privacy control as enabled. Existing zero-telemetry requirements still apply.
- **End-to-end checks remain open** for the independent Raylane API, Tauri on both desktop platforms, live models, mobile resume and switching between P2P and relay. Loopback timings cannot establish mobile performance or rank Rust, Go and TypeScript.

The test mapped the [discovery path](../../packages/contracts/src/environmentHttp.ts) from `/.well-known/raylane/environment` to [`/.well-known/t3/environment`](https://github.com/pingdotgg/t3code/blob/v0.1.18/packages/contracts/src/environmentHttp.ts#L543) and the [protocol header](../../packages/contracts/src/environment.ts) from `x-raylane-orchestration-protocol` to [`x-t3-orchestration-protocol`](https://github.com/pingdotgg/t3code/blob/v0.1.18/packages/contracts/src/environment.ts#L15-L18), preserving the value `2`. WebSocket messages passed through unchanged. These mappings describe only the tested versions. The original observations and screenshots remain in the separate local validation directory.

### Where to resume validation

1. In an isolated environment, send a message from the web, display streaming output and cancel a turn. Handle the same approval across devices. Reconnect and check event order and duplicate actions.
2. On Windows and macOS, measure responsiveness during concurrent terminal input, large transfers and previews. Record latency for each connection, time to first visible reply, memory use and recovery rate. On a phone, test Wi-Fi and cellular handoff, locking, notifications and resume.
3. Establish a regression baseline on a pinned stable release. For each candidate upgrade, check protocol compatibility, permissions, unavailable features and privacy settings. Test upgrade and rollback on database copies. Keep a matching snapshot of the previous version and its data before deciding on cutover.

These are future acceptance targets. API fields, version negotiation and release plans remain open for implementation design.
