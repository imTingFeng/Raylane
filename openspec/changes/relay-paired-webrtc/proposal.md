# Remote transport selection after Relay pairing

## Decision

Use the configured Go or Cloudflare Relay for desktop invitation pairing and encrypted signaling. Keep the same session, device proof, revocation checks and command IDs on all transports. Do not start virtual networks, forward arbitrary TCP ports or store ICE credentials. Retire the bundled mesh, its package hooks, discovery and config. Keep the existing server URL and operator secret outside the source tree.

- Prefer a verified private LAN candidate, then an ordered WebRTC data channel, then the configured Relay. Only negotiate permitted transports when both ends opt in. Keep traffic on Relay until the direct path is ready. A client can switch routes without pairing again.
- Negotiate bounded SDP over authenticated Relay exchanges. Bind the peer to a single paired device and allow only the existing encrypted exchange and thread event operations. Bound message size, queue depth, outstanding requests and handshake time. Release resources on cancellation, replacement, disconnect, host policy changes, pause and revocation. Do not change system or host firewall policies.
- Keep the host relay tunnel and reconnect backoff. Independently check the standby route while a direct path is active. A missed standby heartbeat must not close an authenticated live route. Resume a lost event stream with the last sequence and avoid replaying unkeyed mutations.
- Persist independent LAN and WebRTC preferences, never SDP. Report the actual active transport and standby state. WebRTC requires explicit enablement. Treat unsupported clients as Relay clients. Keep existing device credentials readable and isolate legacy native bootstrap compatibility from desktop invitation pairing.

## Acceptance

Exercise genuine encrypted Relay pairing, verified direct HTTP, ICE/DTLS/SCTP data transfer, event delivery, large replies, transport failure and recovery, authorization changes and simultaneous device isolation. Test local Go relay loss without restarting any production services. Test the existing production Relay only with a separate, transient route and synthetic data. Verify affected packages, packaging tests, translations and repository gates.
