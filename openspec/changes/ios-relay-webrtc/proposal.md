## Why

The native iOS app supports encrypted Relay and verified LAN routes. It ignores the desktop invitation's `apiOrigin` when the static client and Relay are hosted separately. Away from the LAN it also misses the WebRTC path now available to desktop and browser clients.

## What Changes

- Resolve desktop invitations against their validated Relay origin. Preserve existing standalone server-code pairing and saved hosts.
- Give the native client an opt-in WebRTC path for encrypted requests and thread events. Keep the Swift workspace, Keychain and outbox.
- Prefer verified LAN, then ready WebRTC, then Relay. Show the active route and recover without re-pairing.

## Capabilities

### New Capabilities

- `ios-remote-transport` covers desktop invitations and direct transport selection in the native app.

## Impact

Changes affect the Swift client, its bundled local web resources and tests. Reuse the gateway protocol and browser peer adapter. No new host listener, third-party SDK, persistent secret, Capacitor migration or distribution change. WebKit support and network reachability require device verification.
