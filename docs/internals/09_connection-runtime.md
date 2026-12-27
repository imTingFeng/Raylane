# Connection runtime

Web, desktop, and mobile share one connection owner per environment in `packages/client-runtime`.
Platform code supplies storage, credentials, network signals, and lifecycle events; React views
consume the runtime. Keeping retry and session ownership here prevents competing reconnect loops.

## Desktop ownership and background hosting

Electron and Web use the same authenticated connection runtime. The native Windows backend
stops on application quit by default. In **Settings → Environments → This app**, enable
**Keep server running on exit** to leave local agents and terminals running after quit.
Changing the preference restarts the backend immediately. Finish active work first.
Reopen Raylane to reconnect. Disable the preference to return to normal hosting. This does
not install a service or start one at sign-in. macOS and WSL keep their existing lifecycle.

On Windows, the desktop writes a short-lived stop request for the PID it launched.
The owned process can then flush its database and release its runtime record before the
foreground spawner closes. This grace period is part of the existing quit timeout.
An independent server ignores these requests.

The flag applies to an ordinary exit with unchanged bind and Tailscale Serve settings.
An exposure change, disabling local execution or installing a bundled desktop update stops
the desktop-owned server. Quick Local Update waits for backend and worker teardown before
the desktop writes its readiness marker. If a background PID remains alive, the desktop
withholds that marker and the updater waits for exit or times out without changing the install.
A detached backend has no live Electron control pipes for embedded desktop browser
commands or server-initiated desktop updates. For an independently managed host, run
`raylane serve` or use the existing service commands. Desktop exit and update leave that host
alone. With local execution disabled, the desktop only opens saved remote connections.

The version 1 `server-runtime.json` record and `/.well-known/raylane/environment` descriptor share
the environment ID, protocol version and launcher mode. Use `raylane status --json --live`
for a bounded, credential-free loopback probe. It returns `runtime.state` as `verified`,
`unverified` or `not-found`. Without `--live`, the CLI keeps its settings-only behavior.
A verified descriptor cannot grant access or permission to stop a process.

Electron checks the SQLite ownership lock, the identity file, the live record and the HTTP
descriptor before selecting a local host. If the home stays locked through the shutdown
grace period, Electron repeats these checks once. This lets a newly started host finish
publishing its runtime record. An unverified owner still blocks local startup.
For an independent server, Electron uses a saved pairing or the user pairs it with
`raylane pair`. This selection lasts for one desktop session.
For its own background backend, Electron decrypts a separate key file with safe storage
and verifies a fresh readiness challenge before using the existing rotating credential.
Never copy credentials into discovery records, command arguments or renderer settings.

On Windows, the desktop starts opening Chromium's HTTP cache alongside the bundled UI.
A cold cache can delay even the first cross-origin preflight. Loading the window does
not wait for the cache. The pairing timeout and explicit retry behavior stay the same.

## Running the independent builds

Run these commands from the repository root with the workspace dependencies already installed.

| Target             | Build                         | Run                                                                                            |
| ------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| API and agent host | `vp run build:server`         | `vp run start:server`                                                                          |
| Web client         | `vp run build:client`         | `vp run dev:client` for Vite development, or serve `apps/web/dist-client` with an SPA fallback |
| Electron client    | `vp run build:client:desktop` | `vp run start:client:desktop`                                                                  |

The standalone CLI in `apps/server/dist-server/bin.mjs` uses `serve` for foreground operation.
It exposes the authenticated API and the environment descriptor. Visiting its root displays a
pairing hint. It never searches adjacent builds for a Web application. The combined CLI build
continues to ship its own client. The desktop client target builds its Web assets first and
loads them from `apps/web/dist-client`. It ignores inherited development URLs and backend ports.
It omits the local CLI installer, backend recovery worker and bundled server update controls.

The client-only desktop uses `$RAYLANE_HOME/client` for its settings and connection catalog,
with its Electron profile under `client/electron`. Without an override the base is `~/.raylane`.
Pair it once, then reopen it with the same home. Web stores its own catalog per browser origin.
The regular desktop keeps its saved local hosting preference and its existing profile.

For development, set `RAYLANE_HOME` to a fresh directory in each process before starting it.
Keep the server, desktop test profile and installed application in separate homes.
Use **Add pairing link** on the client and paste the server's pairing URL. To issue a fresh
link, run `node apps/server/dist-server/bin.mjs auth pairing create --base-url <origin>`
with the server's home and an origin reachable from the client.
Use a separate one-time code for each client. Avoid putting the code in a shared log.
The selected environment owns project paths, Git operations, terminals and agent credentials.
For a browser on a different machine, use a reachable server endpoint as described in
[remote access](../user/remote-access.md#pair-over-a-lan-or-private-network). Open the Web
client on the Mac and pair it to the Windows host. A loopback address in the pairing URL
would point back at the Mac. Keep the Windows host awake while working. The Mac needs no
local agent installation.

When serving the Web client over HTTPS, pair it with an HTTPS endpoint reachable
from that browser. The API-only server does not serve the UI at its pairing URL.
The Web build does not embed a development server URL. Serve deep links from the same client
entry so a refresh can restore the selected conversation.

### Packaging and independent upgrades

For a single per-user Windows installer with optional roles, see the
[Windows component preview](../raylane/windows-component-preview.md). Its Server runs in
the signed-in user session with a separate tray. Its Client connects through the same
authenticated environment protocol. The commands below build the separate artifacts.

From the repository root, run each target separately. The two client builds both write
`apps/web/dist-client`. The Windows targets need a Windows x64 build machine. Use the
Node version pinned in `package.json` with its distribution `LICENSE` beside `node.exe`.
The Electron target uses the workspace Electron distribution and electron-builder's NSIS tools.

```powershell
node --run dist:server:win:x64 -- --build-version 1.2.0
node --run dist:client:desktop:win:x64 -- --build-version 1.3.0 --keep-unpacked
node --run dist:client:web -- --build-version 1.3.1
```

Artifacts go to `release/standalone` unless you pass `--output-dir`. Each build accepts its
own product version and refuses to overwrite an existing artifact. The server build fetches
the pinned Chrome for Testing archive. For an offline build, append
`--browser-archive C:\cache\chrome-headless-shell-win64.zip` to the server command.
Both packaging and first use verify the archive's length and SHA-256.

Pass `--slim` to the Windows Server or component build to omit the browser archive.
The first preview that needs a browser uses the cached installation or downloads and verifies
the pinned version. Keep the default package for offline use. The slim option cannot be
combined with `--browser-archive` or a prebuilt `--server-dir`.

- **Server** — Extract the entire ZIP into a new folder. Run `.\serve.cmd --port 3773` in
  the foreground. In a second terminal in the same folder, run
  `.\raylane.cmd auth pairing create --base-url http://127.0.0.1:3773` for each local client.
  Substitute the host's reachable origin for remote clients. Omitting `--base-url` gives
  a code only. The launchers include Node and default to `%USERPROFILE%\.raylane\server`.
  Use the same `RAYLANE_HOME` override in both terminals if you choose another data folder.
  Keep that folder separate from the combined application. Git and provider CLIs are host
  prerequisites for the features that use them.
- **Electron** — The local, unsigned NSIS installer installs **Raylane Client**
  (`dev.raylane.client`). It has a separate profile, no bundled host and no combined updater.
  The optional `--keep-unpacked` also saves the executable tree for local verification.
  The existing combined desktop build and installer keep their original identity.
- **Web** — Serve the extracted static files at the site root with a history fallback to
  `index.html`. Keep the same browser origin on upgrade to preserve the connection catalog.

Product versions may differ. Discovery and the WebSocket handshake check the shared
`orchestrationProtocolVersion`. If they disagree, install a compatible build before pairing.
Upgrade manually, one component at a time. Quit the client before replacing it. Before a
host upgrade, stop the old process and back up its data directory. Start the new build with
the same data directory. For rollback, retain the previous packages and restore the matching
host backup before starting an older server if the database changed.

### Workspace behavior

- Below 768 CSS pixels, a docked session directory opens on demand. Use the upper-left
  directory button or `Ctrl+B` / `Command+B`. Selecting a session closes the drawer.
  Widening the window restores the saved dock proportions. Explicit floating directories
  keep their position.
- The session directory groups threads by project and keeps relationships scoped to an
  environment. A related session can be active alongside its parent. A side conversation can
  return a reference to the parent's draft. Provider subagents use their supported read-only view.
- Press `/` outside editors and tool panels to search the visible directory. With focus in
  the directory, `Ctrl+P` or `Command+P` also searches sessions. Elsewhere the file picker
  keeps its configured shortcut. Use `F2` on a session row or **Rename thread** from the session
  menu. Confirm with Enter or cancel with Escape after finishing text composition. During
  IME composition, candidate navigation and confirmation stay with the input method.
- Split a selection into a child to start with a quoted draft. Review it and send it
  explicitly. A failed permission change keeps the child for retry. If you switch sessions
  during setup, the child remains in the directory without changing your current view.
- A draft carries its model, permission and plan selection into the first launch.
  Later turns apply changes before dispatch. Keep the queued message, prompt and attachments
  bound to the original conversation when switching tabs. The browser flushes pending
  draft changes when the page is hidden or left.
- A client can upload attachments while drafting. Select a file in the source shelf to
  insert a reference at the caret. Select the file reference in the message to preview it.
  Image markup replaces the draft's file, invalidates its old upload and preserves inline
  references. The working tree, terminal and tool diff use the selected session's project
  or worktree.
- On reconnect, rebuild the current shell, pending approvals and conversation from the host.
  Do not replay settled user messages in the client.

### Local acceptance checks

Build the host and Web targets, then run `vp run test:client:workspace`. Build the Electron
client target first for `vp run test:client:desktop`. Set `RAYLANE_TEST_BROWSER_CHANNEL=msedge`
to use an installed Edge when the default Playwright browser is unavailable.
The checks create temporary homes and a local Git project, disable external model instances
and use the development replay agent. The Web check deliberately interrupts the first
descriptor request and retries with the same unspent code. It covers renaming from the
directory and header, a quoted child draft with a project file mention, a text attachment
preview after refresh, a declined approval and return to the parent. It also covers
approval recovery, side chats, cancellation, a server restart with an unsent draft, a
terminal write, Git diff, file preview, model selection and a provider question. The desktop
check pairs a hidden repository Electron window, quits and reopens the same Web conversation
using its encrypted catalog.

To exercise the packaged builds, extract the server and Web archives into separate folders
and supply the desktop directory containing `Raylane Client.exe`. The test copies the desktop
payload into its temporary home. It does not install the app or use a live account.

```powershell
node apps/web/scripts/test-standalone-workspace.mjs --server-dir C:\qa\server --web-dir C:\qa\web --desktop-dir C:\qa\client
```

Use older compatible builds with `--initial-web-dir`, `--initial-server-dir` or
`--initial-desktop-dir` to test upgrades independently or together. The Web test replaces
the static site on the same origin during an approval. The host test preserves a draft
across restart. The desktop test reopens a pending Web approval on the new client.
Pass `--combined` after building the combined app to check its connection to the same host.

Build the combined app with `vp run build:desktop` to check two more cases.

- Run `vp run test:desktop:hosting` on Windows to check default foreground exit and the
  **Keep server running on exit** switch. The test switches a draft across two temporary
  projects, checks the filtered shortcut and picker, and changes the disabled Tailscale
  Serve port to verify a new process takes over in the same environment. It then quits
  with an approval pending and checks the PID and owner when a new client takes over. It
  disables background hosting and checks the runtime record is removed. The harness records
  the relaunch request and starts the next repository client itself.
- With all three targets built, run
  `node apps/web/scripts/test-standalone-workspace.mjs --desktop --combined` to open the
  combined desktop against the running API host. It must ask for a pairing, hide local stop
  controls and leave the same process and pending approval available to the next client.

Keep pairing credentials out of test output. Native installation, OS relaunch, automatic
updates, sleep and macOS behavior need separate platform checks.

## One transport retry owner

- The [supervisor](../../packages/client-runtime/src/connection/supervisor.ts) is the sole owner of
  transport retries. Endpoint resolution and opening an RPC session are single attempts. Transient
  failures use jittered, capped exponential backoff that resets only after a connection stays up;
  offline and auth failures wait for an explicit wakeup.
- Foregrounding, network changes, explicit retries, and offline reports probe the established
  session rather than blindly reconnecting (OS offline reports are often wrong, especially for
  loopback). Only a failed probe replaces the socket.
- The [registry](../../packages/client-runtime/src/connection/registry.ts) scopes connections by
  environment. An involuntary disconnect keeps the registration and cached projections; explicit
  removal closes the scope and clears credentials, caches, and drafts. Cloud-account changes apply
  only to relay registrations and must never discard directly paired environments.

## HTTP authorization vs. socket lifetime

RPC sockets authenticate at upgrade, while HTTP requests pull current credentials from the
[authorization service](../../packages/client-runtime/src/authorization/service.ts). Never tear down
a healthy socket because an HTTP refresh failed—renewal failure belongs to the HTTP operation. Live
sockets whose access token nears expiry renew in place on the same session so open conversations are
not interrupted. Session listings retain unrevoked connected sessions after credential expiry so
active connections stay manageable without extending the credential's lifetime.

## Transport health and data freshness are separate

- An open socket does not mean the environment is usable. The RPC session waits for initial server
  configuration, and shell and thread subscriptions maintain their own sync state. Never label a
  failed subscription "reconnecting" when the transport is healthy.
- Cached projections stay readable offline, but must never imply a live connection or overwrite
  newer live data on reconnect.
- **Shell snapshots are intentionally partial.** Servers omit idle subagent children and older
  settled threads on demand; left-out rows load via thread-family, shelf, and search queries. A
  missing shell row therefore never proves a thread is deleted—code that deletes data or worktrees
  on absence must verify with the family or server first.

## Subscriptions, caching, and mutations

- [Thread detail](../../packages/client-runtime/src/state/threads.ts) separates subscription
  lifetime from cache lifetime: mounted consumers share one live stream (stopping when the last
  unmounts), while a short-lived cache retains state and its replay cursor for fast back navigation.
- Commit cached state and replay cursor together only after an update completes. Cancellation must
  not advance the cursor past applied data, and an old scope must not overwrite a newer scope's
  cache.
- Durable subscriptions follow replacement sessions automatically. Reconnection never auto-replays
  mutations—retry and idempotency belong to each operation.
