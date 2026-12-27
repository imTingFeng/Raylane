## 1. Delivery

- [x] 1.1 Add independent build and version inputs, preserving the combined commands and identity.
- [x] 1.2 Assemble the Windows x64 API host and static Web archives and check their contents.
- [x] 1.3 Produce the client-only Windows installer and verify its isolated identity and payload.

## 2. Acceptance

- [x] 2.1 Verify compatible product versions and rejection of incompatible wire versions.
- [x] 2.2 Launch the extracted host and clients with isolated data, pair, reopen a session and check host lifetime.
- [x] 2.3 Verify the combined path, document operations and record validation limits.

### Windows acceptance

The [packaged workspace check](../../../docs/internals/09_connection-runtime.md#local-acceptance-checks)
used a temporary home and the local replay provider. Replacing a compatible host preserved
the environment and an unsent draft. The standalone desktop reopened its encrypted catalog,
resolved a pending Web approval once and left the host running. The combined desktop could
pair with the same host. The API rejected an incompatible protocol with HTTP 426.

The client check ran the actual application extracted from the unsigned NSIS installer.
Interactive installation, uninstallation, signing, public release, automatic updates and
live provider subscriptions were outside this acceptance run.
