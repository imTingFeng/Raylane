# Keep Electron and separate the Raylane client and server

## Why

Restarting a client can interrupt work on the host. A second Raylane process currently fails when another server owns the data directory. The V2 preview also reaches into Electron and the current Web application from presentation components. These dependencies make changes to connection and window behavior expensive to test across platforms.

## What changes

- Keep one Electron desktop shell, React/Vite UI, TypeScript/Effect server and shared client runtime. Use the browser as the primary remote client, including on Apple Silicon Macs. A browser needs no local server.
- Extend the existing version 1 discovery record and environment descriptor, preserving old readers. Distinguish the launcher from permission to control a running process.
- Allow the Windows native local backend to outlive Electron by explicit choice. Preserve the default exit behavior, the existing remote-only setting and the single-data-directory lock.
- Keep independently launched servers outside the desktop process manager. Use normal pairing or an existing saved connection. No automatic credential grant.
- Use the same authenticated workspace in Web and Electron. Keep host capabilities and connection actions in adapters. Retire local-only preview submissions.

## Scope and delivery

`feat/web-ui-v2` is the sole V2 development branch. The foundation came from `feat/web-ui-v2-reboot` at `6e7fb24a`. The [original UI work](../raylane-web-ui-v2/) and [shell research](./shell-and-decoupling-decision.md) ([中文](./shell-and-decoupling-decision.zh-CN.md)) are background. The [design](./design.md), [requirements](./specs/desktop-server-lifecycle/spec.md) and [tasks](./tasks.md) govern current work.

Keep one desktop installer. Do not add Tauri, another service manager, an automatic login task, an independent update channel or a second client state store. Preserve the existing macOS desktop path. Mac-native background hosting, a separate frontend package and changes to the distribution model are outside this batch. The active workspace replaces the preview route. [Independent builds](../../../docs/internals/09_connection-runtime.md#running-the-independent-builds) use the shared protocol and do not require a matching local UI on the server.

## Approved development batch

Use the committed contents of local `develop` at `bab1f9e5` once. Continue on `feat/web-ui-v2` only. Uncommitted files in the other checkout stay there. Do not schedule or perform further develop synchronization.

The acceptance path starts on an empty Windows desktop or a Web client. Pair a host, choose a project and a model, send work, answer a question, approve or decline an action, follow a child task, inspect a change, use a terminal and reconnect without losing the conversation. Keep permission checks in the server. Keep the native project, providers and tools on the selected host.

Prioritize the composer, directory, running conversation and parent/child interactions in the [control inventory](../raylane-web-ui-v2/v1-to-v2-full-control-inventory.md). Advanced panel layouts, store administration, mobile app changes and native Mac packaging do not block this batch. Keep existing supported features when the shared workspace already provides them.
