# Implementation and verification

## 1. Protocol and service discovery

- [x] 1.1 Share the version 1 runtime schema, extend the descriptor with optional launcher metadata and retain old descriptors.
- [x] 1.2 Publish live environment identity and protocol through the existing atomic writer. Reject conflicting identities during pairing.
- [x] 1.3 Reuse the existing foreground and managed-service CLI. Keep the Windows launcher name, accept both POSIX runtime names and verify live status output.
- [x] 1.4 Verify contracts, startup, ownership and cleanup in isolated homes.

## 2. Electron lifecycle

- [x] 2.1 Verify live local hosts before automatic discovery. Preserve manual pairing, saved connections and the ownership guard.
- [x] 2.2 Add a Windows native background preference with a default of off. Provide a confirmed restart and a way back to foreground hosting.
- [x] 2.3 Start and reattach a protected background backend. Separate client exit from deliberate stop, configuration changes and updates.
- [x] 2.4 Test client exit, new client attachment, stale records, failed identity checks, independent services, remote-only and legacy paths.

## 3. Shared UI

- [x] 3.1 Isolate host capabilities, workspace reads and pairing actions from V2 views. Check browser fallbacks and the window bridge in component and IPC tests.
- [x] 3.2 Surface the active hosting state, reconnect and version errors. Keep pairing explicit, including for a new local service.
- [x] 3.3 Use the authenticated workspace for real sends, stream updates, approvals, cancellation and reconnect.
- [x] 3.4 Build standalone client assets with the shared authenticated Vite entry. Retire the local-only preview and its fixtures.

## 4. Platform acceptance

- [x] 4.1 Run scoped type checks, lint, translations, repository gates and affected tests.
- [ ] 4.2 Exercise a packaged Windows client with an active task across quit, relaunch, deliberate stop and update.
- [ ] 4.3 Verify pairing, project access and reconnect in a browser on Apple Silicon against the Windows host. No Mac server is required.
- [ ] 4.4 Before a native Mac release, check the arm64 Electron build, system controls, IME, clipboard, wake and reconnect on macOS.
- [ ] 4.5 Exercise both the current `raylane` and legacy `t3` service executables on a POSIX system. Windows fixtures cover both executable names. Native service installation is still unverified.

## Verification notes

- Windows tests use isolated homes. Local discovery covers a real ownership lock and loopback descriptor. Desktop startup tests use stubbed windows and check independent service, standalone and remote-only sessions.
- Desktop startup checks for an independent server again if it publishes its record during the shutdown grace period. The Windows client starts opening Chromium's HTTP cache while loading the bundled interface. A cold cache had delayed the first pairing preflight before it reached the host. The standalone acceptance run passed with the existing request timeout and retry policy.
- Restarting to apply a hosting change now saves window bounds and closes renderers before unregistering IPC. A Windows hosting run logged three synchronous reads with no listener before the fix. The rerun covered both directions and logged none.
- Keep cold start and exit latency in packaged Windows checks. In development the launcher once took 175 seconds to exit after Electron reported quit. The four launches in the subsequent hosting run took less than eight seconds each to exit after that event. The cause of the variation is unconfirmed. Temporary profile cleanup can separately wait on files held by an input method.
- On Windows, `vp run test:desktop:hosting` exercised four repository Electron launches with the combined build and a hidden window. Default exit released the PID and runtime record. Enabling background hosting through Settings restarted the host. A new client reattached to the original background PID, owner and environment, approved the pending replay task and displayed one request and one response. Disabling the switch released the server and record. The harness intercepts OS relaunch and starts the next client itself.
- Browser tests use the real V2 route and local fixtures. The standalone acceptance runner pairs a separate Web origin and a real host using the local replay provider. Keep packaged Windows and macOS acceptance separate.
- A change to background hosting restarts the server. Test ordinary exit separately from a deliberate stop or a desktop update. For each case, also check that an independently started server keeps its original PID and active work.
- The former preview flag no longer starts a local-only composer. Both clients use the same message and approval protocol.
- Commit `6cf68f50` brought the 27 reviewed paths from the approved develop snapshot `bab1f9e5` into `feat/web-ui-v2` as a single-parent commit. Subsequent V2 work stays separate.
- The API-only build, standalone Web, desktop client and combined desktop build ran on Windows. The split client artifacts exclude the backend and the API build serves no Web application. The standalone runner uses independent origins, reopens an approval, returns a side chat, cancels a later turn, restarts the host and verifies a terminal write via Git and the file viewer.
- On Windows the same run with `--desktop --combined` paired both Electron builds with the standalone host. They left that PID untouched on quit. A second client-only launch restored the saved connection and resolved the Web approval once. Web selected a different replay model, reopened a pending question and retained its answer across refresh.
- Web recovered from an interrupted first descriptor request with the original unspent pairing code. A session renamed with F2 and then through its header retained its Unicode title after a refresh. Splitting a reply created one quoted child draft without sending it. After refreshing, the child retained its prompt, citation, host file mention and uploaded text file. The inline preview read the original contents without adding a reference. After declining approval and refreshing again, the sent file remained in the message, the composer cleared and the parent reopened without the child's draft.
- Chromium component tests cover delayed child creation, permission failures, retry and candidate selection during composition in plain and rich text, search, rename, annotation and image markup. Other checks cover denied clipboard access, keyboard shortcuts on settings pages and pending draft writes when a tab is hidden or left. A native input method and a Mac keyboard require separate manual checks.
- Chromium component tests cover project scopes, mentions, image editing and upload, queue and steer while working, task creation and depth limits, report-to-parent, merge-back and cascade confirmation. Server runtime tests cover queue, recovery and parent notification behavior separately. Replay and fixtures exercise orchestration without invoking a paid model.

## 5. Daily development batch

- [x] 5.1 Integrate the approved develop snapshot, including project-scoped creation and search and phone controls, into the V2 branch once.
- [x] 5.2 Build and start the independent server, Web client and Electron client. Preserve the combined distribution.
- [x] 5.3 Use the authenticated workspace on the new client entry, remove preview-only submissions and retain pairing and startup errors.
- [x] 5.4 Exercise the project directory, real draft promotion, model selection, mentions, attachments, sending, queued work and approvals.
- [x] 5.5 Exercise child tasks, escalation, side chats, return to parent, change inspection, terminal routing and recovery.
- [x] 5.6 Run isolated end-to-end checks with no paid provider fallback. Record outstanding platform acceptance separately.
- [x] 5.7 Evaluate optional native discovery and resume for Codex. Avoid live home imports in automated checks.
