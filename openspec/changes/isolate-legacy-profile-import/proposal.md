# Isolate legacy profile imports

## Why

A new installation must coexist with an active CoByte remote workspace. Automatic Chromium profile reuse, background scans and preselected data make it hard to tell which files a migration will replace.

## What Changes

- Use independent development and production profiles, including on Windows.
- Scan CoByte alongside the existing sources only on request. Require explicit selection and review in Settings.
- Preserve existing and pending databases on non-overwriting imports.
- Keep the current local main-session approval policy for agent requests.

## Capabilities

### Modified Capabilities

- `raylane-plugin-actions-and-scaffold` adds a CoByte source to the existing read-only importer and clarifies the overwrite boundary.

## Impact

Desktop bootstrap, Web Settings, importer SDK, agent tool schema, signed development bundle and legacy directory guards. No live account transfer, automatic pairing conversion or new remote protocol.
