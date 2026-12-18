## ADDED Requirements

### Requirement: Native desktop invitation handling

The native app SHALL use the validated Relay API origin in a desktop invitation for pairing and subsequent Relay traffic. Relay credentials MUST stay off direct routes.

#### Scenario: Separate client and Relay origins

- **WHEN** the user scans or pastes a valid desktop invitation with a distinct API origin
- **THEN** the app pairs through that Relay, verifies the confirmation code and reconnects to the saved Relay

#### Scenario: Invalid origin

- **WHEN** the invitation declares an unsafe or malformed API origin
- **THEN** the app rejects it before sending credentials to any endpoint

### Requirement: Native direct transport and recovery

The app SHALL prefer verified LAN, then mutually enabled and verified WebRTC, then encrypted Relay for requests and live events. It MUST report the actual route and preserve the paired identity.

#### Scenario: Phone outside the LAN

- **WHEN** both peers enable WebRTC and an encrypted probe succeeds outside the LAN
- **THEN** the app sends workspace requests and live thread events over WebRTC without requiring another pairing

#### Scenario: Direct path unavailable

- **WHEN** WebRTC is disabled, unsupported, blocked or lost
- **THEN** the app can continue on an authorized Relay, resume events from the last applied sequence and avoid replaying uncertain unkeyed writes

#### Scenario: Active host changes

- **WHEN** the user switches hosts, backgrounds the app or disables the peer
- **THEN** stale callbacks cannot reactivate the old peer or deliver events to another host
