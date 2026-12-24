# Ship standalone Raylane clients and servers independently

## Why

The standalone builds already run separately. A user still needs a checkout to assemble them, and the existing desktop installer also carries the host. This change supersedes the single-installer limit in [the original client/server proposal](../raylane-v2-client-server-decoupling/proposal.md). The combined edition stays available.

## What Changes

- Add separately versioned, locally buildable Windows x64 artifacts for the client-only Electron app and API host, plus a portable static Web client.
- Keep the combined installer available. Preserve the current repository and a single versioned wire contract so compatible binaries can be upgraded independently.
- Verify the deployed contents and pair outside the source tree. Document installation, compatibility, upgrade and rollback boundaries.

## Capabilities

### New Capabilities

- `independent-distribution` covers packaging and consuming separately delivered builds.

## Impact

Build scripts, package metadata, release checks and operator documentation change. The risks are native dependency omissions, application identity collisions, and incompatible builds connecting. Acceptance requires a clean standalone launch, pairing and reconnect, and an unchanged combined build path. Repository moves, public releases, updater feeds, system services and changes to user profiles are outside this proposal.
