## Purpose

Provide one Windows installation with independently runnable Client and Server components. Preserve the same V2 workspace, authenticated environments and ongoing host work when a client is changed or closed.

## ADDED Requirements

### Requirement: Selectable installation and maintenance

The Windows x64 installer SHALL offer Client and Server under one per-user product in one selected directory. It SHALL initially select both, require at least one for installation and present the previous selection during maintenance. A user SHALL be able to add, repair or remove one component without reinstalling the other. Full removal SHALL be explicit.

#### Scenario: Install each supported selection

- **WHEN** installation finishes with Client only, Server only or both
- **THEN** the selected roles, a common launcher and matching shortcuts are available
- **AND** Client alone has no host runtime or preview browser, Server alone has no Electron or V2 desktop assets, and both use a single product registration
- **AND** the optional launch at completion starts the selected roles once on a fresh install.

#### Scenario: Invalid selection or target

- **WHEN** neither role is selected, a selected payload fails verification or the requested location belongs to an unrelated installation
- **THEN** setup rejects the operation before activating a partial installation or touching the unrelated product
- **AND** the installed component selection and previous working versions remain recoverable.

#### Scenario: Modify or remove

- **WHEN** a role is added or removed
- **THEN** the installation record, shortcuts and sign-in actions match the resulting selection
- **AND** removing Client leaves Server work intact and removing Server leaves the remote-capable Client usable
- **AND** ordinary removal preserves the separate user data directories and connection catalog.

### Requirement: Deterministic launch selection

The common executable SHALL support automatic, explicit Client and explicit Server entry points. An explicit entry SHALL override preferences for that invocation only. Starting a component that is already running SHALL reuse the verified instance.

#### Scenario: Automatic entry

- **WHEN** the user launches `Raylane.exe`
- **THEN** a single installed component starts alone
- **AND** when both are installed the default starts both, the ask preference offers a choice, and the Client-only preference starts only the UI.

#### Scenario: Explicit entry

- **WHEN** the user launches `Raylane.exe --client` or `Raylane.exe --server`
- **THEN** only the requested component is launched or activated, with no implicit start or stop of the other component
- **AND** a missing component gives an actionable maintenance message, while conflicting arguments return a usage error without starting either component.

#### Scenario: Repeated and concurrent requests

- **WHEN** shortcuts, sign-in startup and an in-app start request race
- **THEN** there is at most one manager for the selected local host, one server owner per data directory and no duplicate primary Client for the same profile
- **AND** a previous user stop is not reversed by an ordinary reconnect or an unrelated Client launch.

### Requirement: Independent local hosting from the Client

The installed V2 Client SHALL offer a bounded local start action and separate launch and exit preferences when a managed Server is available. It SHALL remain capable of using saved remote environments while the local host is stopped, missing, starting or unhealthy. Closing the UI SHALL preserve the running Server by default.

#### Scenario: Launch preference and optional local start

- **WHEN** the user chooses to open the Client without starting a local Server
- **THEN** the Client opens without spawning a host, changing the selected remote environment or rewriting saved connections
- **AND** the user can explicitly start an installed host later or see how to add a missing component.

#### Scenario: Client closes, crashes or upgrades

- **WHEN** a Client is closed, crashes, restarts or upgrades with a running task or a pending approval
- **THEN** the host remains available and work is not replayed
- **AND** a user-selected stop-on-quit is considered only for an ordinary explicit quit and the verified instance started for that Client session, subject to active-work protection.

#### Scenario: No host integration

- **WHEN** a Web browser or the separate client-only distribution lacks the installed local management bridge
- **THEN** existing pairing and remote workflows remain available without privileged lifecycle controls.

### Requirement: Local instance verification

Discovery SHALL confer no authority over a server. Local management SHALL be restricted to the authenticated current-user installation and a proven host. Connection SHALL use the existing compatibility and pairing rules.

#### Scenario: First connection and return

- **WHEN** the installed host is ready and the local Client has a valid connection for that environment
- **THEN** it can reuse the protected catalog without prompting or resetting the selected remote project
- **AND** a new host requires user-approved local pairing, with a manual pairing option if the private handoff is unavailable
- **AND** no credential is put in a shortcut, process argument, installation record, discovery record or log.

#### Scenario: Other owner, stale record or incompatible host

- **WHEN** a different service or standalone process owns the home, a port is reused, the owner proof fails or the protocol is incompatible
- **THEN** the application reports a specific status and avoids taking over, stopping or starting a second instance against that home
- **AND** compatible external hosts remain eligible for ordinary authenticated connection without local process controls.

### Requirement: Background manager and tray

Server SHALL run in the Windows user session without a Client window, Electron runtime or visible console. Its independent tray SHALL report readiness, task and approval counts when available, and provide local management actions including start, stop, restart, logs, pairing, optional sign-in and explicit exit.

#### Scenario: Manage a stopped or active host

- **WHEN** the user starts only Server, closes Client or requests the server entry a second time
- **THEN** the same tray remains accessible and distinguishes starting, ready, stopping, stopped, deferred work, external ownership and failure
- **AND** unavailable activity data is displayed as unknown
- **AND** Stop keeps a restartable manager, while Exit completes a safe stop and removes the tray.

#### Scenario: Sign-in and recovery

- **WHEN** the user opts into or out of sign-in startup for an installed component
- **THEN** only the corresponding per-user startup action changes, with both off by default
- **AND** a restarted manager reattaches only after verification, does not replay a task and exposes a retryable error if recovery fails.

### Requirement: Work-aware stop and restart

Stopping, restarting, replacing or removing a managed Server SHALL check active work at the host, including nonterminal turns and outstanding human input. The host SHALL serialize admission and shutdown decisions so concurrent work cannot silently be interrupted.

#### Scenario: Work in progress

- **WHEN** the user requests a disruptive operation during active work
- **THEN** the user can cancel, wait for completion or explicitly acknowledge interruption
- **AND** waiting preserves existing streams, decisions, cancellations and the ability to withdraw the deferred action, while new work is visibly deferred or rejected
- **AND** a restart waits for the previous owner to release state before selecting the next owner.

#### Scenario: Status unavailable or shutdown fails

- **WHEN** activity or identity cannot be verified, or graceful shutdown times out
- **THEN** automated maintenance and shutdown stop with a visible reason and leave pending files and the current owner intact
- **AND** no process is terminated on the basis of its name, directory or port.

### Requirement: Component-safe updates

Updates SHALL verify the affected payloads, preserve unchanged roles, retain the selected components and support failure recovery. A purely Client operation SHALL never require a managed Server to exit. Product version differences SHALL be allowed when the shared protocol is compatible.

#### Scenario: Replace Client during a task

- **WHEN** Client is updated, repaired or removed while Server is running
- **THEN** Server keeps the same process, start time and environment, work continues and approvals can still be resolved exactly once
- **AND** a later Client can use the retained profile and reopen the same conversation.

#### Scenario: Server maintenance or failed activation

- **WHEN** a Server update, full uninstall or rollback would affect the active host
- **THEN** work-aware shutdown is required before changing the active host version
- **AND** failed verification or activation preserves a usable installation or reports an explicit database recovery requirement without opening migrated data with an incompatible binary
- **AND** existing independent and combined products and external servers remain untouched.
