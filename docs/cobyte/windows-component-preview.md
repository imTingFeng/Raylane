# Raylane Preview for Windows

This local, unsigned Windows x64 preview installs Client and Server in a single per-user directory. The independent Client, Server and Web builds use the Raylane name and the dark cat icon where supported. The combined CoByte desktop keeps its existing name, installer and data. No account, project or credential migration runs at setup.

[Implementation and acceptance](../../openspec/changes/windows-component-installation/acceptance.md) · [中文操作与验收](../../openspec/changes/windows-component-installation/design.zh-CN.md) · [Standalone deployment](../internals/09_connection-runtime.md#packaging-and-independent-upgrades)

## Install and launch

Run `Raylane-Preview-<version>-win-x64.exe` in a disposable Windows user session for preview testing. Windows x64 and .NET Framework 4.8 are required. Git and provider CLIs belong on the computer running Server. The installer selects both components initially. Leave at least one checked and use an empty folder such as `%LOCALAPPDATA%\Programs\Raylane Preview`. The optional desktop shortcut points to the default entry. Both sign-in actions are off initially. The last page offers to launch the selected components. It leaves that option off during maintenance.

| Entry                                   | Client installed    | Server installed     | Both installed       |
| --------------------------------------- | ------------------- | -------------------- | -------------------- |
| Raylane or `CoByte.exe`                 | Client              | Server and tray      | Both by default      |
| Raylane Client or `CoByte.exe --client` | Client              | Offer to add Client  | Client only          |
| Raylane Server or `CoByte.exe --server` | Offer to add Server | Start or show Server | Start or show Server |

The **Raylane Preview** Start menu group contains only available entries. To add a missing component, reopen the installer. Explicit entries leave the default choice unchanged. In the desktop environment settings, choose both, ask each time, or Client only. Answering No at the launch question opens only Client. Cancel starts neither. A second invocation activates the existing window or tray in that profile.

If **CoByte Components Preview** is already installed, setup reuses its registered folder and component choices. Close Client, finish pending work and select **Update or repair** for each installed role to refresh both the software and its icon. Setup replaces the shortcuts and sign-in entries that belong to this installation. Existing profiles, the `CoByte.exe` launcher, `CoByteServer.exe`, the uninstall key and the connection protocol remain compatible. Keep this folder separate from the combined CoByte installation.

## Connect and control Server

- Start the local host from the connection screen, environment settings, or the Server shortcut. Starting it leaves the active remote project selected. Client can connect remotely even if the local host is unavailable.
- The local tray starts the API on loopback. On the first connection choose **Pair local Server**, check the origin, environment ID and version, then accept or decline the native prompt. Future connections use the encrypted Client catalog. The tray can also show a single-use local pairing link valid for two minutes. Keep the link private. A loopback link is only usable on the same computer.
- Use **Show status** to check the version, address, active work, approval and question counts, connected clients or the reason a check failed. Use **Open logs** for diagnostics. An unknown count must never be interpreted as zero.
- **Stop** keeps the tray available. **Restart** waits for the previous process to release the data directory. **Exit Server** stops the verified host and closes its tray. Use the individual sign-in switches in Client settings or the Server switch in the tray. Unchecking one leaves the other unchanged.
- Closing Client preserves Server by default. The optional stop-on-quit setting only covers a normal explicit quit of the Client session that started that Server. Last-window close, a crash, an update or a later Client reusing the host do not trigger that policy. The tray lives in the signed-in Windows session. Signing out can stop it.

When Server reports active work, **Cancel** keeps it running. **Yes** waits for work to finish. While waiting, resolve current approvals or questions, cancel work, and close terminals that must end. **Cancel pending stop** restores admission. If the manager disappears, an uncommitted wait expires after 30 seconds without a renewal. **No** opens a separate interruption confirmation. Accepting it can lose unsaved work and disconnect clients. A failed identity check or release timeout leaves the owner alone. Use the original tray for an independently started instance.

## Import local projects and providers

Starting with `0.1.0-local.26`, install or update **both** roles on the computer that already runs CoByte. Use the same Windows user. The combined app can remain open. The Client must be paired to the local component Server. Older Servers, remote connections and the standalone Web app do not offer this action.

1. Open **Import from CoByte** on the welcome page or under **Settings → Bots & Remote → Portable Git Config Sync**. This local action does not use Git. Check the source and destination. The usual paths are `~/.cobyte/userdata` and `~/.cobyte/server/userdata`.
2. Select providers and projects independently. Clear either section to skip it. Search large project lists by title or folder. Missing folders are unavailable. Temporary and archived projects require an explicit choice. Selecting a child includes its parent when needed. Existing roots are reused.
3. Match ambiguous accounts to an existing instance only after checking its identity. Review the selection and choose **Confirm import**. The review expires after ten minutes. Reopen the preview after changes to the source, destination or connection. Close or cancel the review to leave the destination unchanged.
4. Check each result. Use **Provider settings** to complete setup and **New thread** to start in an imported project. Reopening the importer will not duplicate existing roots or replace their settings. If a folder was added with incomplete metadata, correct that project in Settings.

The importer reads project metadata and safe provider settings. It excludes conversation history, provider sessions, credentials, environment variables, executable paths, scripts and automatic pulls. Disabled providers stay disabled. Profiles that depend on custom accounts, commands, secrets or other runtimes may arrive as disabled templates. Review the provider and model before sending a message.

The Server accesses the original working directories. Edits in a new thread affect those files. Native CLI tools can use their existing login, memory, skills and project instructions, and can write their own normal session records. A detected Codex summary and a reported skill count indicate availability only. The provider controls retrieval. Changing Windows user, Server computer, CLI home or account overlay can change the available context. No memory or skill files are transferred.

## Change components and recover

### Local Client-only UI builds

Run `node --run dist:client:update` on the Windows account that will build local UI updates.
The maintenance package under `release/client-updates` requires a registered Raylane Preview
installation with Client already present. Quit only Client and run the update. Keep Server
running. The installer has no Server payload, component selection or server stop step.
The installed launcher and the trusted desktop origin stay unchanged.

The desktop client opens a single conversation in reading mode with performance metrics
below the composer. Choose **Collaboration → Auto** next to the model picker to route
work across models. Select a template or set each tier's model in the same panel.
Choose **Normal chat** to turn collaboration off for this conversation.
Use **Session menu (…) → Quick Commands & Dock** to reveal all
controls, or the focus icon to return. The choice persists locally. Opening files keeps
reading mode active. On reload, a lone file pane next to the main chat starts closed.
The file remains available in the thread. Custom multi-tool layouts are preserved.

Use `node --run ui:push` once or `node --run ui:watch` while editing Web sources.
After a successful build, the same Windows user signs a renderer snapshot with a
non-exportable local key. The matching preview shell verifies it and reloads its UI.
The normal draft store and recent timeline anchors survive a reload. Transient menus,
selections and operations in progress in the renderer can be interrupted. Finish
uploads before pushing. Use `node --run ui:reset` to return to the bundled UI.
Pass `-- --version <version>` to the UI commands when targeting a different local build.
The account key authenticates local builds only. It does not isolate processes running
as the same user. Only run builds from a trusted checkout.

For Vite module refresh use `vp run dev:client` in a separate Web profile. Changes to
main, preload or native code still require a Client update.

## Local Server hot updates

Build the standalone preview once with `node scripts/build-standalone.ts server --slim --local-hot --build-version 0.1.0-local.32 --output-dir release`.
Install that Server during an idle window. Earlier versions need one restart to load the watcher.
Standard builds have the watcher disabled. Use these commands from the same Windows account and a trusted checkout.

| Command                   | Effect                                                                |
| ------------------------- | --------------------------------------------------------------------- |
| `node --run server:push`  | Build and sign the local logic module once.                           |
| `node --run server:watch` | Publish changes to the module and its imports while the command runs. |
| `node --run server:reset` | Restore bundled behavior in the running process.                      |

The entry is `apps/server/src/hot/logic.ts`. It covers quota family labels, renewal cooldown and default routes on collaboration strategy changes.
Updates apply on the next call. They leave existing sessions and running tasks intact.
Other changes including provider startup, database, transport, contracts and native dependencies still need a Server update.
Pass `-- --version <version> --base-dir <server-profile>` for another target. The defaults are `0.1.0-local.32` and `COBYTE_HOME` (otherwise `~/.cobyte/server`).
Check `hot/<version>/status.json` in that profile for the PID, active digest and state. Bad signatures, incompatible versions and invalid modules keep the previous logic. Runtime faults restore the bundled implementation.
Signing authenticates local builds. Only publish trusted source code.

When the status strip is visible and online, it checks subscribed providers every minute.
It requests an update after ten minutes, after a quota reset or after five minutes on a failed read.
Disabled provider health checks and read-only connections skip automatic requests.
Gray rings indicate an unavailable reading. An expired Gemini session can be retried in the background without sending a prompt.

### Full installer maintenance

You can cancel on the review page or while files are being extracted. While the cancellation question is open, the installer waits before changing the active installation. Once activation starts, use the maintenance helper's own prompts for locked files and active work.

Run the same installer again, check the roles to keep, and review the selection. Checking a new component adds it. Clearing an installed one removes it. Select **Update or repair** only for a role you want to replace. To remove the final role, uninstall **Raylane Preview** from Windows Settings. Use this installer for all maintenance. The legacy Quick Local Update and combined-product cleanup paths refuse this installation.

1. Close Client before replacing or removing it. If Windows still has its file open, wait for the lock to clear and choose Retry. Cancel preserves the previous selection. Client-only maintenance leaves Server, active sessions and approvals running.
2. A Server replacement checks the proposed bundle and database history, requests a work-aware stop, then checks again with the previous owner gone. Keep the matching database snapshot and previous Server until the new generation has been verified. An incompatible protocol, failed preflight or refused stop prevents activation.
3. If setup is interrupted, rerun it as the same Windows user in the same folder. Its protected journal restores the original selection before commit, or finishes cleanup after commit. Do not move the journal, edit the manifest or delete the prior generation by hand.
4. After an upgrade startup error, inspect the tray and Server logs first. Check for another owner, a port conflict, a missing file, or incompatible migrations. Prefer a compatible repair. Rolling back a migrated database requires a matching backup. Stop all owners, preserve the current database including its WAL and SHM files, and use the previous manifest alongside the matching SQLite snapshot for an operator-managed recovery. Never open newer data with an unverified older executable. Automatic database restore is outside this preview.

| Location                                                                             | Purpose                                                                                                       |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Installation root                                                                    | `CoByte.exe`, `components.json`, maintenance helper, uninstaller, versioned `Client` and `Server` directories |
| `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\CoByte.Components.Preview` | Per-user product registration, role and sign-in choices                                                       |
| `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`                                 | Optional `Raylane Preview Client` and `Raylane Preview Server` entries                                        |
| `%USERPROFILE%\.cobyte\client`                                                       | Client profile and encrypted connection catalog                                                               |
| `%USERPROFILE%\.cobyte\server`                                                       | Standalone host home, local port preference, database and logs under `userdata`                               |
| `%USERPROFILE%\.cobyte\components\<installation-id>`                                 | Launch preferences, current-user protected ownership proof and `backups\<snapshot-id>`                        |

The component launcher treats `COBYTE_HOME` as the parent of the three profile directories. The standalone ZIP's CLI accepts a Server home directly. For a lab, set a separate parent before starting the component launcher and use its `server` child for the ZIP. Do not aim either at a live combined profile. Ordinary uninstall preserves these data directories. A fresh install has a new identity and control key. Its saved port helps the retained catalog reconnect and grants no authority over a listener already there.

## Local builds

Use the pinned Node distribution with its license, workspace dependencies, Visual Studio 2022 Roslyn targeting .NET Framework, Rust with the x64 MSVC target, the Windows SDK and the local NSIS 3 toolchain. Set `COBYTE_CSC`, `RC` or pass `--makensis` for a nonstandard compiler location. The following command builds both roles, verifies the offline browser and native executables, and emits a single installer under `release/components`. Use a new build version or output directory on each run.

The native entry points start the managed launcher and Server manager. They retry a Windows access violation at most twice during startup. Once the worker signals that it can begin handling the request, the entry point returns the worker's exit code without replaying the request. Pairing returns the verified local environment with the consent result in a single call. Existing connection catalogs require no migration.

Run `node --run test:components:win:x64 -- --pairing --client-dir <extracted-client> --server-dir <extracted-server> --web-dir <web-dist>` to simulate failures on both sides of the startup signal and verify consent, pairing and reconnection in an isolated profile.

```powershell
node --run dist:components:win:x64 -- --build-version 1.0.0-preview.1 --browser-archive C:\cache\chrome-headless-shell-win64.zip
```

To use independently versioned outputs, build each standalone role with `--keep-unpacked`, then add `--client-dir <extracted-client> --server-dir <extracted-server>`. Both inputs must declare compatible orchestration and local control protocols. The new package uses the same validated role files plus the Server manager. The static Web archive stays separate. Retain the previous combined and split artifacts for independent deployments. No publication, update notification or installation occurs in this build command.

Run `node --run test:components:wizard -- --client-dir <extracted-client> --server-dir <extracted-server>` to test selection, cancellation while unpacking, maintenance and uninstall. The test compiles a lab-only installer and uses a private desktop, registry hive and shell folders. Append `--solid` for the slower production compression mode. Use the [clean Windows rehearsal](../../openspec/changes/windows-component-installation/acceptance.md#remaining-clean-windows-rehearsal) for real-user integration.
