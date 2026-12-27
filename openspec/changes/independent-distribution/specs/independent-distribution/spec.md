## Purpose

Allow operators to deploy the host, Web UI and desktop client separately.

## ADDED Requirements

### Requirement: Independent artifacts

Each standalone target SHALL be distributable with its own product version and without the other target's executable. The existing combined installer SHALL retain its identity.

#### Scenario: Deploy outside the checkout

- **WHEN** an operator extracts the Windows API host archive and launches it without the checkout
- **THEN** it serves the environment descriptor and API without serving the Web application
- **AND** the separate desktop installer provides a client that can pair without starting a local backend
- **AND** the static Web archive can be served independently.

#### Scenario: Incomplete artifacts

- **WHEN** a required runtime dependency is missing or a client package contains a host payload
- **THEN** packaging or validation fails with the offending artifact identified.

### Requirement: Compatibility across product versions

Clients and servers SHALL use the versioned wire contract for compatibility and preserve existing authentication checks.

#### Scenario: Upgrade the client alone

- **WHEN** a compatible client with a different product version reconnects after closing
- **THEN** it can reopen the existing conversation and the host continues to run.

#### Scenario: Unsupported protocol

- **WHEN** the host advertises an incompatible orchestration protocol
- **THEN** the client reports the incompatibility and does not start a session on that connection.
