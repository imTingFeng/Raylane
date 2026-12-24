# Windows component delivery and lifecycle

[中文实施方案和验收矩阵](design.zh-CN.md) · [Normative scenarios](specs/windows-component-installation/spec.md) · [Work items](tasks.md)

## Scope and baseline

The design below records the approved baseline. The [operator guide](../../../docs/raylane/windows-component-preview.md) and [acceptance evidence](acceptance.md) cover the implemented preview. The Windows adapters use x64 C# with .NET Framework 4.8 and WinForms. This keeps the native taskbar, registry, DPAPI and named-pipe integration in one Windows-only build without an Electron dependency in Server.

This change extends the unarchived [independent distribution](../independent-distribution/design.md). Keep one repository and one versioned protocol. The Windows preview consumes independently versioned payloads. Neither the default route nor the setup wizard needs the legacy combined backend. Retain separate artifact commands and keep the combined application available until migration is approved.

| Area                 | Reusable implementation                                                                                                                                                                                                             | Missing behavior                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build                | [Standalone staging](../../../scripts/build-standalone.ts) and [payload checks](../../../scripts/lib/standalone-payload.ts)                                                                                                         | One installer must consume two verified roles and remember their selection.                                                                             |
| Startup              | [Desktop bootstrap](../../../apps/desktop/src/app/DesktopApp.ts), [standalone preload](../../../apps/desktop/src/preload.ts)                                                                                                        | The combined desktop supervises an optional child. The pure Client has no local lifecycle IPC. Neither routes all three entries.                        |
| Host identity        | [Runtime record](../../../packages/contracts/src/serverRuntime.ts), [ownership](../../../apps/server/src/serverOwnership.ts), [connection rules](../../../docs/internals/09_connection-runtime.md)                                  | Discovery proves availability only. A separate manager must prove authority before stopping or resuming a host.                                         |
| Background operation | [Desktop background session](../../../apps/desktop/src/backend/DesktopBackgroundServer.ts), [host stop signal](../../../apps/server/src/cli/server.ts), [existing service support](../../../apps/server/src/service/bootService.ts) | Electron can retain its own child. The independent host has no dedicated tray or work-aware lifecycle controller.                                       |
| Tray                 | [Remote access tray](../../../apps/desktop/src/window/RemoteControlTray.ts)                                                                                                                                                         | Its device actions belong to Electron. Server-only installation must work without it.                                                                   |
| Updates              | [NSIS include](../../../apps/desktop/resources/installer.nsh), [quick update](../../../apps/desktop/resources/local-update.ps1)                                                                                                     | Whole-directory process discovery, process termination and root swaps can affect the other role. A component install needs a separate maintenance path. |

The previous Windows checks exercised pairing, host restart, client relaunch and compatible independent builds. They did not install or remove a shared product or update it during live work. Keep that evidence separate.

## Installation and ownership

Use per-user Windows x64 NSIS setup with a component page, target selection, review and finish page. Reuse the staged Electron Client and portable Server before they become the existing independent artifacts. Verify role allowlists, runtime dependencies, architecture, declared product and wire versions, browser archive digest and required entry points before activation. Keep a separate product registration for the preview. Reject overlap with unrelated or legacy installs, including nested target paths and directory links. The common launcher and maintenance code are mandatory. Server Manager belongs only to the Server selection.

```text
<root>/
  Raylane.exe
  components.json
  Client/<version>/Raylane Client.exe
  Server/<version>/RaylaneServer.exe
  Server/<version>/runtime/node.exe
  Server/<version>/server/bin.mjs
  Maintenance/
```

The installation manifest owns schema version, installation identity, active role versions, compatible control protocol and checked relative payload roots. Bind each role to fixed entry names. Reject missing, corrupt or escaping paths. Store no user credentials or command strings. Pin a validated manifest generation through a launch. Serialize setup, maintenance and launch activation against it. Publish the new record atomically after verification. Repair a missing payload explicitly. Add or remove only shortcuts and registrations owned by this installation.

Keep mutable state outside the install root. Preserve the independent Client catalog and Chromium profile under `$RAYLANE_HOME/client`. The packaged Server uses the existing standalone launcher default `~/.raylane/server` for its home. Make role-specific overrides explicit. Never pass a Client profile as the Server home. Leave the combined product's data, legacy profiles and unrelated running hosts untouched. Preserve user data on ordinary uninstall. Treat incompatible or occupied homes as conflicts, never as empty profiles to initialize.

## Launch and settings

Implement one small Windows GUI launcher and a native tray application, preferably reusing the repository's Rust/Windows toolchain. This keeps Electron out of Server-only installations. Use fixed structured arguments and a per-user single-instance channel. Repeated requests activate the existing Client or open the manager's status. The Server ownership lock remains authoritative across installations and home overrides.

| Entry         | Client alone        | Server alone         | Both                                                                        |
| ------------- | ------------------- | -------------------- | --------------------------------------------------------------------------- |
| `Raylane.exe` | Open Client         | Start or show Server | Start both by default, ask or open Client according to the saved preference |
| `--client`    | Open Client         | Offer to add Client  | Open Client only, leave Server state unchanged                              |
| `--server`    | Offer to add Server | Start or show Server | Start or show Server only                                                   |

Resolve the requested role before side effects. Reject contradictory or unknown role arguments. Ask offers **Start both**, **Client only** and **Cancel**. Explicit requests never rewrite defaults. Finish-page launch uses the installed selection on first install. A maintenance finish must not silently restart a deliberately stopped host. Per-role sign-in startup is opt-in, independent of launch preferences, and invokes the explicit entries. Removing a role removes only its own startup registration.

For both roles, request the host first and show the Client without waiting indefinitely for readiness. Show loading, failure, ownership conflict and retry in the Client. Keep remote login and project selection usable. The default exit policy leaves the host running. Optional stop-on-quit applies only to normal explicit quit, with a verified association to the instance started for this Client session. It excludes closing a window, a crash, updates, a reused host and remote connections. Resolve busy-work confirmation before Client IPC disappears.

## Local management and pairing

Keep pure Client mode. Do not restore the combined desktop's backend pool, CLI installation, recovery worker or updater in it. Add only a capability-detected, typed local bridge for installation status, preference changes, start, authenticated lifecycle requests and local pairing. Validate a trusted top-level app sender and a closed set of parameters in the main process. Web, external pages, iframes, tool results and remote peers receive no process control. Put the controls in the existing V2 environment settings and in the local connection empty state. Preserve the normal remote catalog and the active project when a Server is started.

Use an installation-scoped, current-user local endpoint with explicit permissions and server identity verification. For manager-to-host operations use a private bootstrap channel, a per-launch challenge and protected reattachment material. Reuse proven local identity checks and existing pairing/session APIs. Never trust the PID, filename, port, runtime label or an installation path alone. A loopback descriptor, live owner lock, environment ID and negotiated protocol are prerequisites for contact. A manager additionally needs proof of control over that exact instance. A pre-existing independent service remains connection-only.

Reuse the saved encrypted catalog first. For a new local host, show its verified identity and require a user pairing action. Permit a one-use handoff through the protected local channel after consent. If unavailable, show the standard pairing flow. No new HTTP management endpoint, invitation in process arguments, automatic remote trust or plaintext credential in a log. The existing discovery record and orchestration wire format remain compatible.

The manager owns the tray and its lifecycle. Distinguish stopped, starting, ready, waiting for work, stopping, failed and external ownership. Display observed version, endpoint, task and approval status, last failure and retry. Offer Open Client when installed, pairing, logs, start, stop, restart, sign-in preference and exit. Stop retains the manager. Exit withdraws its tray after a verified stop or leaves an external host untouched. A manager restart authenticates the survivor before reattaching. Never create a silent failure loop or replay an agent request.

## Work protection

Let the Server own activity accounting and the final admission decision. Count nonterminal provider runs, pending approvals and questions, queued, scheduled and delegated work, and live terminal activity separately. Avoid double counting a turn waiting on input. Include connected clients in the warning. Treat unavailable data as unknown. Recheck in the Server when authorizing a stop. A tray snapshot cannot authorize shutdown.

1. A disruptive action asks the verified owner to prepare stop for the current instance. Record the reason and a bounded operation identity. Serialize concurrent requests and preserve the user's ability to cancel.
2. If busy, offer cancel, finish current work first, or confirm interruption explicitly. Let outstanding inputs, cancellations and work required to settle an existing turn through. Block new unrelated starts consistently across all submission paths. Surface queued work and pending approvals. Do not silently drop scheduled work. A persistent terminal or unanswered question may require a user decision.
3. The host rechecks activity under the same admission decision, flushes persistence and relinquishes ownership. The manager waits for exit and record release. A stale request cannot target a replacement PID. Timeout or loss of proof blocks the operation. Never escalate to a directory-wide kill.
4. Restart only after release. Verify the new identity, compatible descriptor and readiness. A reconnect restores state from the owner without resubmitting work. A crash or cancelled maintenance must not leave admission permanently closed.

## Update and migration strategy

Support changing one role by running the same package again. A preview does not register the combined auto-update feed. Route component installations away from legacy process scans, whole-root swaps and broad uninstall cleanup. Guard both updater entry points and the installation target. Shared launcher or manager replacement is a separate coordinated operation when a live binary is affected.

Stage the changed role beside its predecessor, verify it and check compatibility with the unchanged role. An incompatible pair requires a coordinated compatible update or a visible refusal. A Client-only change leaves the host, tray and running tasks intact. Server replacement, removal and complete uninstall use the work-aware stop sequence. A stalled or rejected stop leaves the active set intact. Commit the new selection, shortcuts and versions together. Recover interrupted transactions on the next invocation. Keep the previous binaries until readiness passes. A post-migration database rollback requires a matching backup or the existing supported recovery path. Never launch an older schema reader blindly.

The independent Web build remains deployable at a stable origin. Server-only means an API host plus local tray. It does not expose an unauthenticated Web app. Existing standalone Client, Server and combined targets remain independently testable. A later decision about replacing the legacy installer identity must include a migration rehearsal.

## Repository boundaries and evidence

Keep the installation and process lifetime adapter in native Windows and desktop code. Reuse existing orchestration and provider state and the authenticated client runtime. Keep any new local schemas separate from public discovery. No plugin-specific behavior, new public remote method, telemetry, new MCP tool or provider credential access. Respect the `ui-slots-v01` seam if settings touch it, update the ten locale catalogs and verify the existing 14-seam ledger. Use the V2 branch's approved integration base. Preserve the existing merge and index.

Validate in layers using the [acceptance matrix](design.zh-CN.md). Record exact builds, observed results, exclusions and residual risk. Test with disposable homes, real native binaries and a local replay provider. Rehearse installation, sign-in and removal in an authorized disposable Windows environment. Do not launch setup or an installed desktop from an agent console. Extracted-payload checks and simulated lifecycle tests have separate evidence levels.
