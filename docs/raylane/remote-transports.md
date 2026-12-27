# Remote connections after Relay pairing

The desktop connector uses the configured [Raylane Relay](../../infra/raylane-relay/README.md) for invitations, confirmation and encrypted signaling. The same paired device can use LAN, WebRTC or Relay for requests and thread events. The desktop distribution no longer ships a mesh daemon or creates virtual network interfaces. This protocol carries Raylane application messages only.

## Pair a desktop

1. Configure a trusted Relay on the host in **Remote access**. The operator provisions a shared `RAYLANE_RELAY_HOST_TOKEN` for the service and the host. The host stores it in the OS credential store or the encrypted vault. Keep it out of client settings, invitations, logs, and source control.
2. Enable remote access and wait for **Relay connected**. Use **Pair device**. Open the short-lived link in **Raylane Relay connections** on the other PC. Check the six digits on both devices and approve the intended access level.
3. Choose LAN and WebRTC independently at the host and for the saved connection. Each direct path requires permission at both ends. After pairing or reconnecting, the client attempts enabled direct paths before initial shell sync and falls back to Relay when direct routes are unavailable.

The invitation carries its Relay API origin and an opaque route token in the URL fragment. A separate static client origin can serve the pairing page. Desktop and PWA clients reject invitations without a valid route token. The desktop server rejects direct pairing, including the native one-step endpoint. The standalone web server retains its local bootstrap and its separately authenticated native server-code API when a Relay is absent. Existing paired credentials remain readable.

## Path selection and privacy

| Priority | Requirements                                                                                 | Behavior                                                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| LAN      | A LAN listener on the host, a private endpoint and LAN enabled on both sides                 | Verify the signed-in host fingerprint and short-lived nonce with an encrypted probe. Send the Relay route token only to the Relay origin. |
| WebRTC   | Both desktop peers opt in and the host network policy permits UDP, STUN and the peer address | Exchange an encrypted offer and answer via Relay. Use a reliable, ordered ICE/DTLS/SCTP data channel bound to the paired device.          |
| Relay    | A working configured Relay path                                                              | Carry encrypted messages and event streams when direct paths are unavailable.                                                             |

The desktop client prefers LAN by default. A new pairing initializes an unset host LAN preference without changing an explicit opt-out. The gateway never enables a LAN listener or changes a firewall rule. A host bound to loopback has no desktop LAN endpoint to advertise.

WebRTC is off by default. Enabling it permits discovery through `stun.cloudflare.com:3478`. STUN sees the source address and the peer receives ICE candidates. When LAN direct is disabled, WebRTC filters private/intranet/CGNAT/ULA ICE candidates (`10.0.0.0/8`, `100.64.0.0/10`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`) and redacts private `raddr` fields in SDP so direct sessions use public addresses only. Fake-IP TUN ranges (`198.18.0.0/15`) are always excluded. The host honors the existing Raylane egress policy, including its UDP setting. A preference change does not modify that policy. Managed networks can log or block connections. No public TURN service is required. The configured application Relay remains the fallback.

## Pair the native iOS app

1. On the computer, open **Remote access**, connect the Relay and enable WebRTC. Select **Pair device**.
2. In the native app, scan the invitation QR code or paste the complete link. Compare the six digits and approve the intended access on the computer. The app uses the invitation's Relay API origin even if the pairing page is hosted elsewhere. The separate server-code form only applies to standalone servers.
3. Under **Settings → Networking** or **Paired Hosts → Transport**, enable **WebRTC Direct** for that pairing. The phone keeps the encrypted Relay available during negotiation. A verified private LAN path takes priority. The app displays **WebRTC** and the measured round-trip time only after a successful encrypted heartbeat.

If the badge stays on Relay, check both WebRTC preferences and network restrictions. A network switch, returning to the foreground or re-enabling the option starts a fresh negotiation when eligible. A failed direct channel falls back to Relay and retries after 30 seconds. Pending events resume from the last sequence. A saved connection with the wrong Relay origin needs a fresh invitation.

The native build runs `node scripts/build-ios-webcore.ts` before SwiftPM or XcodeGen. This builds the isolated transport resource from the same browser peer adapter used by the remote PWA. Swift holds the session keys and verifies encrypted replies. If the resource or WebRTC is unavailable the app can still use LAN and Relay.

## Recovery and diagnostics

- Starting remote access with a saved Relay retries temporary network failures, including a connection reset during the TLS handshake. The host shows **Relay reconnecting…** and checks outbound policy on each attempt. The host Relay tunnel and HTTPS diagnostics honor `HTTPS_PROXY` and `NO_PROXY` for non-private `https:`/`wss:` endpoints while keeping LAN and loopback routes direct. A policy rejection, invalid certificate or HTTP authentication failure during manual startup is reported as an error. Pairing stays unavailable until the Relay connects.
- The host maintains its Relay tunnel. The client checks an active route every 12 seconds by default and checks the standby Relay every 30 seconds during direct sessions. A failed standby check leaves a healthy direct connection and stream intact. New pairings and new direct negotiations require a reachable Relay.
- A failed direct request can fall back to Relay. Reads and supported command-ID writes can retry. An unkeyed mutation with an uncertain outcome is not replayed. The same command ID is used across retries. The client resumes a thread from its latest synchronized sequence.
- If all paths fail, reconnect attempts continue with backoff capped at 30 seconds. A returning Relay can restore a saved session and negotiate a new direct route. Disconnect pauses automatic reconnect. Remove deletes the saved connection. Pausing the host or revoking a device closes its direct session. An offline Relay alone cannot establish revocation.
- The desktop connection row shows the active transport, the latest heartbeat round-trip time, and the recent combined application payload rate. These figures exclude ICE, TCP, TLS and link overhead. A standby warning is independent of the active route.

## Verification

Run these commands from the repository root with the workspace dependencies and Go 1.25 or newer available.

```sh
node plugins/plugin-remote-gateway/scripts/test-relay.mjs
node plugins/plugin-remote-gateway/scripts/test-transports.mjs
```

The transport test starts a temporary Go Relay, a private HTTP listener, two real loopback WebRTC peers and an isolated synthetic gateway. It exercises SAS pairing, encrypted messages and events, independent outages, automatic recovery, command ID preservation, access checks and revocation. It never restarts an installed service.

With permission to use UDP and public STUN, pass `--network-ice` to exercise the default ICE configuration on local network interfaces. This still uses two peers on the same computer. The test also covers a stalled standby check and repeated failed reconnects.

For an operator-authorized cloud check, run the transport test with `--configured-relay` in a process that already has `RAYLANE_REMOTE_RELAY_URL` and `RAYLANE_RELAY_HOST_TOKEN` injected securely. Use a trusted WSS origin. Only the new random test route is interrupted. The LAN and WebRTC endpoints in this command still run on the same machine. A WAN acceptance test requires two separate hosts on the intended networks.
