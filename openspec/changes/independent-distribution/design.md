# Independent distribution

## Design

Keep one source tree. Build the three standalone targets directly, using independent version inputs. Package the API host with its runtime dependencies and a Windows launcher in a relocatable archive. Produce an Electron client installer with a separate application identity and no server payload. Package the static SPA for deployment with history fallback. Fail the build on missing runtime files, mixed payloads or unresolved workspace dependencies.

The server retains ownership of projects, sessions and approvals. The standalone Electron client retains its client profile and encrypted connection catalog. Use the existing discovery and orchestration protocol version checks across the client runtime and server. A change to a package version alone must not invalidate a compatible session. Keep protocol changes in the contract package. No new host seam, credentials, background service or migration of live state is needed.

## Alternatives and risks

Separate source repositories add release coordination and require a published contract and dependency strategy. Forked wire formats require a translation layer and a migration schedule. Independent product versions and a single wire format avoid both costs. Distinct installer identities keep upgrades and removal from taking over the combined application.

## Rollout and rollback

Exercise extracted artifacts with isolated data, including pairing and reconnect after closing the client. Validate incompatible protocol handling and inspect installer metadata. Preserve existing commands and installer identity. Operators can retain the previous compatible client and host packages. Server database downgrades require the existing backup and restore procedure.
