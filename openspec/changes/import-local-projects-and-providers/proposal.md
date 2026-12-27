# Start new Raylane threads with existing Raylane projects and providers

## Why

The Windows component preview has its own Server profile. Reinstalling it retains that profile, but a first install cannot pick up the combined desktop's projects. Portable config sync can map provider templates and the legacy importer can copy an entire state database. Neither provides a project-only import with usable provider mappings. The operator wants to start fresh threads in the same working folders and keep the provider's normal access to existing instructions, skills and memory.

## What Changes

- Add **Import from Raylane** to configuration sync for a trusted local Raylane installation. Read the combined profile on the Server computer on demand, show a preview, and let the user select providers and projects separately.
- Match local provider identities, retain safe configuration and valid model references, and show which instances require setup. Use the same project directories with safe metadata and parent relationships. Skip duplicates and preserve unrelated target state.
- Open an imported project and start a new thread using the selected provider's normal home. Show setup issues without reading private memory or credential contents.
- Keep the source read-only. Exclude old threads, native session bindings, attachments, scripts, secrets, telemetry, other settings and installer-time migration. Full conversation migration is a separate goal for the formal release. Cross-machine file transfer is outside this local preview.

## Capabilities

### New Capabilities

- `local-project-provider-import` covers scoped discovery, approval, import, repeat runs, and new-thread readiness on the local Server.

### Modified Capabilities

None. Existing portable bundles, legacy sources, approval requirements and the Client–Server handshake retain their contracts.

## Impact

The V2 settings panel, plugin control plane, provider settings and project services need a narrow integration. The key risks are accidentally exposing credentials, opening the wrong account, importing session state, and duplicating or replacing active projects. The [design](design.md) and [acceptance scenarios](specs/local-project-provider-import/spec.md) address these risks. Deliver a separately versioned local preview after isolated validation. Keep installed Raylane and previous installers intact.
