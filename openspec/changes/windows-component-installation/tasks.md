## 1. Package and selection contracts

- [x] 1.1 Define and validate the component manifest, role paths, installation identity, compatibility checks and launch preference model. Cover malformed records and path escapes.
- [x] 1.2 Share verified standalone staging across the current builds and the component installer. Prove the three payload selections, versions, native dependencies and offline browser boundaries.
- [x] 1.3 Build per-user NSIS setup, component selection, finish behavior, maintenance, shortcuts and uninstall. Preserve registration, data and the previous selection on cancel or failure.

## 2. Launch and independent lifetime

- [x] 2.1 Implement automatic, Client and Server launch dispatch. Test the nine entry/selection combinations, conflicting arguments, ask/cancel and concurrent activation.
- [x] 2.2 Implement a current-user manager and tray independent of Electron, including status, explicit retry, normal stop, restart, exit, logs and per-role sign-in controls.
- [x] 2.3 Verify ownership and readiness, private control and manager reattachment. Test stale records, an unrelated process on the same port, another home owner and mismatched protocols.

## 3. Server and Client integration

- [x] 3.1 Add authoritative work status and work-aware stop preparation in the host. Check admission races, approvals, questions, queued and delegated work, scheduler behavior and terminal handling.
- [x] 3.2 Test cancellation, deferred stop, deliberate interruption, graceful release, restart, owner change and failed shutdown. Confirm that no fallback terminates unrelated processes.
- [x] 3.3 Add the bounded local-management bridge, saved local pairing and user-approved first pairing, with no change to ordinary remote access. Verify sender and credential boundaries.
- [x] 3.4 Add V2 start and exit preferences, explicit local start, sign-in settings, status and recovery. Test unavailable roles, offline mode, Client close, quit, crash and relaunch. Sync locales.

## 4. Safe maintenance

- [x] 4.1 Exclude component installations from legacy root replacement, broad process cleanup and unrelated update feeds. Verify guards in setup, uninstall and Quick Local Update.
- [x] 4.2 Verify staged per-role updates, failure recovery, partial selection maintenance, compatible version skew and rollback boundaries after database migration.
- [x] 4.3 Exercise a Client upgrade and removal during live host work, then reconnect and resolve a pending request once. Exercise Server replacement with the same activity checks.

## 5. Verification and handoff

- [x] 5.1 Run targeted native and application tests, type checks, formatting, lint, Knip, zero telemetry, i18n, seams and strict OpenSpec validation. Record each result independently.
- [x] 5.2 Build local Windows x64 payloads, inspect the actual archives, run the isolated packaged-client replay, and check the combined product and standalone Web regression paths.
- [ ] 5.3 Rehearse the [acceptance matrix](design.zh-CN.md) in a disposable Windows profile or VM. Separate installation, tray, sign-in and removal from extracted-payload checks.
- [x] 5.4 Document entry points, component maintenance, profiles, pairing, task interruption, rollback, measured evidence, outstanding risks and release limits.

## Evidence status

See the [A01–A16 acceptance evidence](acceptance.md). The NSIS wizard, uninstaller and tray menu were exercised on a private desktop with isolated profiles, real role payloads and a private Windows registry hive. Item 5.3 remains open for the unmodified installer under a fresh account, notification area and actual Windows sign-in. The test machine had no disposable VM or Windows Sandbox. No live installation was used.
