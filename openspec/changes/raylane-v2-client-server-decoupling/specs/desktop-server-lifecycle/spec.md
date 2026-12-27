## ADDED Requirements

### Requirement: Local discovery preserves ownership

The client SHALL distinguish server identity from process ownership and SHALL preserve compatibility with descriptors that omit launcher metadata.

#### Scenario: Service or standalone server owns the data directory

- **WHEN** a live independent server holds the lock and its loopback descriptor matches the recorded host
- **THEN** the desktop SHALL use the saved connection or offer normal pairing without starting a competing process
- **AND** client exit and update SHALL leave the independent server running

#### Scenario: Ownership cannot be confirmed

- **WHEN** a locked directory has stale, incompatible or contradictory discovery information
- **THEN** the client SHALL withhold credentials and avoid stopping or replacing the owner

#### Scenario: Older host is paired explicitly

- **WHEN** a paired host omits launcher metadata
- **THEN** the client SHALL use the existing protocol checks and hide unsupported management controls

### Requirement: Windows background hosting is opt-in

The native Windows desktop SHALL default to stopping its own backend on quit and SHALL allow a user to enable background hosting with an explicit restart.

#### Scenario: Ordinary exit in background mode

- **WHEN** a user quits a Windows client with a ready background backend
- **THEN** the backend SHALL continue running and a subsequent client SHALL verify the same backend before reattaching
- **AND** discovery and settings SHALL contain no plaintext credentials

#### Scenario: Return to normal hosting

- **WHEN** a user confirms turning off background operation
- **THEN** the client SHALL stop only its verified backend and resume normal startup and shutdown

### Requirement: Web and remote-only clients do not manage local processes

The browser and a remote-only desktop SHALL support pairing without requiring local server startup or Electron APIs.

#### Scenario: Remote work on a Mac

- **WHEN** a browser connects to an authorized Windows host
- **THEN** the projects and agent processes SHALL remain on the selected host
- **AND** desktop-only controls SHALL be absent
