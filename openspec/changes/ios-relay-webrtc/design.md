## Context

The desktop emits an invitation fragment with a Relay origin and route token. Pairing and signaling must go through that Relay. The standalone server-code endpoint is separate. The existing native WebCore serves workbench views that may be absent during chat.

## Decisions

1. Validate the fragment origin and route token before sending the hello. Keep the selected origin in the existing host record. Omit Relay authorization on LAN probes, direct exchanges and streams.
2. Reuse the shared browser peer and ordered data channel in a dedicated local WKWebView with no external navigation. Bundle the adapter during the existing iOS WebCore build. Keep SwiftPM functional without generated assets by treating an absent adapter as unavailable. Keep the key material, authentication and reply verification in Swift. Pass only SDP, sealed envelopes, bounded stream frames and request lifecycle metadata across the bridge.
3. AppConnectionManager owns the active host and route lifecycle. Only negotiate after opt-in and host confirmation via host.info. Send rtc.offer over Relay. Respect LAN privacy settings and the browser adapter's candidate filters. Use existing Relay while negotiating, with bounded timeouts, cancellation and generation checks on every transition. A ready LAN path wins.
4. Route exchange and events together. Resume from the last applied sequence. Only retry safe reads and idempotent operations retaining the original command ID. Surface ambiguous writes and authentication failures. Close the peer on host switch, background, revocation, opt-out or path loss. Renegotiate when eligible.

## Trade-offs and verification

The bundled adapter avoids a new native dependency and duplicate framing logic. WebKit may restrict ICE gathering or suspend an inactive view. Require a real encrypted round trip before showing WebRTC and keep Relay usable on failure. Validate using isolated fixtures and a physical phone on Wi-Fi and cellular. No server seam or stored session schema changes. Disabling WebRTC restores the existing transport choices.
