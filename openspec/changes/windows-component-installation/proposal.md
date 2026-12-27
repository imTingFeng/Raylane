# Ship a single Windows installer with independent Client and Server components

## Why

The [independent builds](../independent-distribution/proposal.md) already support different product versions, pairing and reconnection. A Windows user must still choose separate downloads or the coupled desktop. The current local updater can treat a background server in the installation directory as a stale process. A client update could therefore interrupt an unrelated agent turn.

## What Changes

- Offer one per-user Windows x64 installer with two checkboxes, one location, one installed product and maintenance operations. Keep producing the existing independent artifacts and Web site. Keep the current combined build available during the transition.
- Provide a small default launcher and explicit Client and Server shortcuts. Retain the V2 workspace and the standalone API host. Let the user choose whether to start the local host at launch and separately decide whether it stays up after Client exits.
- Put host supervision and tray actions outside Electron. Support stopping after work finishes, deliberate restart, manual start, optional sign-in startup and recovery of a previously verified instance.
- Change the installation and update boundary to the selected component. Preserve running work, independent profiles, approval state and the existing authenticated wire protocol.
- Document the [implementation design](design.md), [Chinese operator flow and acceptance matrix](design.zh-CN.md) and [execution checklist](tasks.md).

## Capabilities

### New Capabilities

- `windows-component-installation` covers installation, modification, entry selection, management of the installed local host, lifecycle preferences and safe component replacement.

### Compatibility

The independent distribution remains buildable and retains its published behavior. The application-level connection contract remains unchanged. Installation state and authenticated local lifecycle control belong to this new Windows capability. This proposal makes no change to the global update feeds.

## Impact

Affected areas include Windows NSIS packaging, the launcher and tray, desktop IPC and settings, host lifecycle and task accounting, updates, localization and isolated acceptance tests. The critical risks are replacing the wrong installation, launching a duplicate owner, exposing a management credential, losing access to an existing catalog and stopping active work during maintenance.

Acceptance requires all three component selections, all three entries, a live approval handed from Web to a restarted Client, and component updates during work with a verified unchanged host where required. A generated installer or an extracted application alone does not establish successful system installation.

## Limits

The first delivery targets the current Windows user session. System-wide services, pre-login hosting, native Mac packaging, a fourth Web component, new remote administration, automatic migration of existing profiles, signing and public release are outside this change. The preview must not overwrite a developer's existing install.
