# Raylane adoption and release checklist

[简体中文](./raylane-adoption-plan.zh-CN.md)

**Workstation acceptance is separate from the repository timeline.** Keep the existing CoByte remote session running while developing Raylane in isolated worktrees. Before switching tools, verify sections 1–5 and remote recovery in sections 13–14 on an independent test system. History migration is optional. Keep the old installation available for rollback.

An open box means the outcome still needs confirmation. Some features already exist. Record the build, environment and observed result when closing a check. The checklist grants no permission to import accounts, publish, push or delete anything.

## Baseline · 2026-12-25

Use the [phase-one decisions](./phase-one-decisions.md) for branch disposition, test evidence and the development baseline. The personal adoption checks below track separate workstation tasks.

- The [open-source development and release plan](./open-source-release-architecture.md) records decisions, registry observations and workstation handoff steps. Use short-lived branches from `main` and open PRs against `main`.
- The archive starts from `develop` at `a92b23aa`. Main and develop had 1 and 109 unique commits respectively. Review remote brand cleanup at `8493e7b4` and the local migration test at `48ac4519` first.
- [x] `feat/raylane-client-ui` was merged in `78af62f4` and its remote branch was deleted.
- [ ] Record the operating system, Client and Server versions, source revision, installation mode and test outcome for each machine. Store local paths, account names and raw evidence privately.

## P0 · Daily development

### 1. Subscriptions and models

Use disposable fixtures for migration tests. Keep the live server, its database, port and remote connection separate. Never copy login sessions, keys or tokens into a report.

- [ ] Complete the protected provider import with approval in Control Center. Confirm the target server retains its identity.
- [ ] List the providers to test privately. Check for duplicate instances and keep disabled accounts disabled until explicitly enabled.
- [ ] For each approved provider, verify authentication, subscription, models and quota in the target environment.
- [ ] Check each provider's model list, custom models and reasoning levels.
- [ ] Check quota, usage accounting and refresh behavior. Complete a real turn with every provider in daily use.

### 2. Development environment

- [ ] Import project directories and settings, then verify each project points to the intended worktree.
- [ ] Check MCP, skills, plugins, default models and collaboration templates.
- [ ] Check keybindings, appearance, language and personal preferences.
- [ ] Reconcile automations and schedules before enabling them on a second server.
- [ ] Start a new session and verify project instructions and development context load.
- [ ] Check both Git author and committer identities before creating public commits. Use the intended personal address or a private GitHub address.

### 3. Real work session

Use the [daily development audit](./raylane-daily-use.md) to find the controls. Keep the Server and the old installation on separate data directories.

- [ ] Open a real project, start a session, read and edit files, then run terminal commands.
- [ ] Review Git diffs, commit and push a separately authorized change.
- [ ] Exercise subtasks, child sessions, parallel work, approvals, stop, retry and resume.
- [ ] Close the Client during work, confirm the Server continues, then reopen the Client and reconnect to the active task.
- [ ] Verify recovery after a computer restart.
- [ ] Complete one real development request end to end in Raylane and record the outcome.

## P1 · Engineering migration

### 4. Rename regressions

The earlier report marked six initial failures fixed and identified six more. It recorded a low-concurrency rerun of 860 previously timed-out files. Of the failures, 342 also reproduced in same-named tests on the old version. Keep those cases separate from confirmed rename regressions.

Retain the baseline and retry reports privately. Share only sanitized case names, platform details and outcomes.

- [ ] Correct five TypeScript/Swift pairing fixtures and verify interoperability across iOS, desktop and Server. (2026-12-25 Windows, `fix/raylane-rename-regressions`: updated `packages/surface-bridge/src/remote.test.ts`, `ios/Tests/RaylaneCoreTests/GoldenVectorFixture.swift`, and the `raylane.push.v1` APNs golden ciphertext across TS and Swift; all 9 TS suites / 82 tests passed and all 24 Track 0 fields plus APNs ciphertext match byte-for-byte; pending `swift test` on macOS to close.)
- [x] Correct the GitHub username case-normalization assertion in repository parsing. (2026-12-25 Windows, `fix/raylane-rename-regressions`: `packages/source-control-github/src/server/gitHubRepositoryResolution.test.ts` 18/18 passed.)
- [ ] Isolate Windows symlink permission failures, rerun affected tests and classify remaining historical failures. (2026-12-25 Windows, `fix/raylane-rename-regressions`: added `symlinksSupported` guards to `DesktopClientSettings.test.ts` — also fixing its Windows `readLink` path-separator assertion — `importer.test.ts`, `ExternalTunnelService.test.ts`, and `externalTunnelLauncher.test.ts`; the first three passed 35/35, `Round-3 Finding 2` in `externalTunnelLauncher.test.ts` passed on isolated rerun in 16.3s, and `externalTunnelLauncher.ts` is unchanged against `develop`, confirming the earlier 14 timeouts were slow-shell host timing issues rather than new regressions; historical failure classification from the original-host CSVs remains pending on that machine.)

### 5. Branches and checkouts

**Protect the shared Git directory.** Run `git worktree list` and `git rev-parse --path-format=absolute --git-common-dir` before moving or retiring any checkout. Preserve the common directory while other checkouts depend on it.

- [x] Confirm the rename fix tip `e17be2c4` is in `origin/develop` at `a92b23aa`. Section 4 still tracks platform verification.
- [ ] Confirm remote integration before retiring the fix branch. Recheck each original-host feature branch for unique work before removing it.
- [ ] Verify the primary checkout, history, remotes, local changes and worktree dependencies.
- [ ] Retire unused worktrees only after approval and verification that no unique changes remain.

### 6. Product identity

- [x] Audit runtime names, repository URLs, former GitHub identities, CLI commands, environment variables and configuration paths.
- [x] Reconcile the brand branch with independent startup, Raylane-first preferences and the current migration safeguards. Rebuild and exercise the Ghostty PTY bridge from source.
- [ ] Inspect Windows launchers, shortcuts, uninstall entries, installer names, icons and version metadata.
- [x] Review GitHub Actions, main-branch release settings, README, developer guides and installation instructions.
- [ ] Retire obsolete compatibility paths only after checking migration and recovery. Preserve historical commits and design archives.

2026-12-27 · The [integration review](./brand-cleanup-audit.md#integration-review) compares the preserved brand branch `8493e7b4` with `develop` at `4f4896ed` and records the subsequent updates at `ae24a03d` and `78105473`. The rebuilt PTY bridge matched the checked-in asset. The [Windows and Ubuntu checks](./brand-cleanup-audit.md#verification-at-78105473) passed at the default deadlines. Swift pairing on macOS, installed application behavior, migration recovery and release signing require separate acceptance.

2026-12-25 Windows · [Brand audit](./brand-cleanup-audit.md) on `chore/raylane-brand-cleanup` from `develop` at `25274c87`. The checkmarks cover source and configuration review. Windows packaging and installer tests passed. Installed shortcuts, registry, uninstall and version resources still need an installed build. Hosted services, signing and migration recovery remain open.

## P1 · First Client release

Compare the [workspace design](./raylane-workspace-design.md) with the running Client. Separate missing behavior from implemented behavior awaiting acceptance.

### 7. Main workspace

- [ ] Check the project tree, session list and task states in the sidebar.
- [ ] Navigate the Git-style conversation timeline, branches and minimap. Expand, collapse and locate child sessions.
- [ ] Check the live task tray above the composer, child windows and pinning to the right sidebar.
- [ ] Ask a read-only question with `/side`, return the result to the parent and verify independent drafts.
- [ ] While busy, queue, prioritize and withdraw messages. Test error recovery, retry and fallback model selection.
- [ ] Distinguish ordinary confirmations from high-risk approvals. Check `Ctrl+K` and full-page settings.
- [ ] Disconnect and reconnect without losing drafts.

### 8. Right workspace

- [ ] Review current tasks, changed files and Git diffs.
- [ ] Exercise staging, single-file rollback, commit and pull request actions on approved test work.
- [ ] Run multiple terminal tabs and manage long-running background processes.
- [ ] Pin and switch child sessions. Preview attachments, images and HTML.

### 9. Models and quota

- [ ] Check the shared entry for the primary model and collaboration mode, model search and reasoning levels.
- [ ] Check multi-provider rings, weekly and five-hour limits, and multiple Gemini quota groups.
- [ ] Check time to first token, total duration, throughput and cache statistics.
- [ ] Hide and restore quotas, inspect refresh failures, switch accounts and confirm model preferences persist.

## P2 · AI collaboration

### 10. Delegation and review

- [ ] Verify automatic, commander and current-model-only modes and L0/L1/L2 collaboration levels.
- [ ] Decide when to reuse an owner and resume a child session based on context relevance.
- [ ] Check parallel execution, asynchronous results, independent review, rework and final synthesis.
- [ ] Edit model, reasoning and role settings in templates. Save, copy and apply them.
- [ ] Compare actual cost and speed on equivalent tasks. Check multi-level AI review feedback and stale findings.

### 11. Persistent assistants and memory

- [ ] Give each assistant its own identity, model preferences, memory and context boundaries.
- [ ] Link assistants and regular sessions, support many-to-many project assignment and allow sessions without a project.
- [ ] Check takeover, continuation and handoff. Retain goals, decisions and task relationships after compaction.

### 12. Proactive tasks

- [ ] Support schedule, event and condition triggers for mail, messages, repository changes, progress and blocker alerts.
- [ ] Let the Server check for changes first, stay silent on no change and suppress duplicate runs.
- [ ] Test retries, reconnection, execution permissions and cost budgets.
- [ ] Create, edit, pause, resume and remove rules.

## P2 · Installation and remote access

### 13. Independent Windows components

Follow the [Windows acceptance record](../../openspec/changes/windows-component-installation/acceptance.md) for isolated checks and the clean-machine rehearsal.

- [ ] Install Client alone, Server alone and both together on clean Windows.
- [ ] Update the Client without interrupting Server tasks. Update the Server while preserving pairing and data.
- [ ] Check boot and sign-in behavior, tray controls, stop, restart and exit.
- [ ] Cancel, repair and roll back setup. Uninstall, reinstall and reopen retained user data.

### 14. Remote access and WebRTC

- [ ] Connect two test hosts. Exercise LAN, WebRTC and Relay with independent pairing. Record direct connection success and latency. Do not replace a working production pairing.
- [ ] Recover from network loss and exercise relay unavailability.
- [ ] Access projects, sessions and terminals remotely and switch hosts.
- [ ] Connect a macOS browser to Windows Server. Switch an iPhone between Wi-Fi and cellular.

### 15. Bots and external channels

- [ ] Connect the official QQ bot and check direct and group task dispatch, approvals and receipts.
- [ ] Integrate Feishu, DingTalk, Telegram and WeCom as needed.

## P3 · Platforms and release

Use the [cutover guide](./raylane-cutover.md) for prerequisites and recovery. Obtain separate approval for release tags, distribution and publication.

### 16. Native iOS app

- [ ] Register `eat.didyou.raylane` with Apple Developer and configure Notification Service, Widget and Share extensions.
- [ ] Verify App Groups, Keychain, push entitlements and the App Store Connect record.
- [ ] Compile and test Swift on macOS, generate the Xcode project and build for the simulator.
- [ ] On an iPhone, check pairing, Face ID, message streaming, terminal, approvals, attachments and push.
- [ ] Check Live Activity, Widget and sharing. Package and exercise a TestFlight build.

### 17. macOS Client

- [ ] Build separate Apple Silicon arm64 and Intel x64 packages, inspect architecture, sign and notarize.
- [ ] Test input methods, clipboard, sleep, wake, reconnection, offline plugins and updates.
- [ ] Check high-refresh interactions on both Windows and macOS.

### 18. npm and plugins

- [ ] Use the [registry snapshot](./open-source-release-architecture.md) to check actual permissions for `raylane`, `@raylane` and both SDKs. Public queries did not establish availability or ownership.
- [ ] Verify CLI and SDK contents, trusted publishing and provenance. Keep workspace manifests private and obtain separate publication approval.
- [ ] Sign the production plugin catalog and test online installation and offline loading.

### 19. GitHub and release channels

- [ ] Follow the [phased plan](./open-source-release-architecture.md) to review branches, governance and CI. Transition to protected `main` through a PR after approval.
- [ ] Verify install scripts, the release mirror, private relay and plugin catalog on `raylane.didyou.eat`.
- [ ] Test the Windows component installer, especially remote access with Client alone. Follow up on SignPath and Apple signing and notarization.
- [ ] Verify upgrades from older releases, channel isolation and artifact integrity. Obtain approval for GitHub Releases, npm publication and TestFlight uploads separately.

## Final step · Retire CoByte

- [ ] Verify subscriptions, a complete work session, preservation of important records and independence of the Git repository.
- [ ] Once approved, disable old startup entries and stop the old Server.
- [ ] Archive the old program and data. Confirm recovery is possible before deciding separately whether to uninstall.
