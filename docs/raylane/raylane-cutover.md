# Raylane cutover

The migration keeps the Git history of the original repository. The integration branch uses the new product identity. Publishing artifacts and promoting the integration branch to main are separate actions.

## Local verification

1. Install the locked workspace with pnpm install --frozen-lockfile. Run vp run check:changed against the integration base, node scripts/check-seams.ts --base develop, node scripts/check-zero-telemetry.ts and node scripts/i18n-check.ts.
2. Build the desktop client with vp run build:client:desktop and the separate server with vp run build:server. Build the CLI with vp run --filter raylane build. Check node apps/server/dist/bin.mjs --help before using the CLI.
3. Follow the [Windows component guide](./windows-component-preview.md) to test a fresh installation, local pairing, a remote connection, a project, a provider turn and a restart. Confirm that the standalone server writes under ~/.raylane/server and the existing CoByte installation is untouched. Do not share a running database between installations.
4. Build the native embedded UI with node scripts/build-ios-webcore.ts. On macOS, generate the native project from ios/XcodeApp/project.yml and verify all four targets. The Capacitor shell is a separate build.

## Before releasing

- Verify that imTingFeng/Raylane is the original repository and that the release workflows on the intended release branch refer to that name. Keep the repository secrets and variables with their existing external names until the corresponding GitHub settings have been migrated.
- Provision eat.didyou.raylane and the NotificationService, WidgetExtension and ShareExtension suffixes. Check group.eat.didyou.raylane, the shared keychain group, push entitlements and the App Store Connect record against the signing profiles.
- Confirm npm ownership and trusted publishing for raylane, @raylane/plugin-sdk and @raylane/plugin-ui-renderer. Run node scripts/verify-public-sdk-pack.ts. The workspace manifests remain private for both SDKs.
- Verify the live service domains before changing DNS or update feeds. The signed local test catalog is historical. Regenerate and sign a release catalog against the final artifact locations and test plugin installation offline.
- Verify Windows installation and maintenance, macOS signing and the native iOS archive before distributing those builds. Release tags, GitHub Releases, npm publication and TestFlight uploads require separate approval.

## Recovery

Keep the old installation and its profile intact until the new client has passed a real work session. If a cutover fails, close the new client and use the previous installation with its own profile. Preserve both data directories for diagnosis. Keep the Git common directory available while any linked worktree still depends on it.
