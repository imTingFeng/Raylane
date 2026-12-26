## ADDED Requirements

### Requirement: Explicit CoByte migration and profile isolation

Raylane SHALL start in an independent profile. On explicit scan the signed importer SHALL recognize CoByte and the existing legacy sources, and SHALL report available categories without changing the source. Agent-initiated imports MUST retain main-session approval checks.

#### Scenario: Two installations coexist

- **WHEN** Raylane starts alongside an existing CoByte installation
- **THEN** it uses a separate profile without copying Chromium state, scanning legacy accounts or restarting the other installation

#### Scenario: Review a selective import

- **WHEN** the user requests a scan and selects categories in Settings
- **THEN** the review shows source, destination, selected categories and replacement consequences
- **AND** cancelling sends no import request

#### Scenario: Preserve existing data

- **WHEN** a request does not permit overwriting and the target database or pending snapshot exists
- **THEN** the importer skips that database and leaves the prior files intact

#### Scenario: Preserve unrelated profile data

- **WHEN** only keybindings are replaced
- **THEN** previous bindings can be restored from backup and server identity, pairings and conversation history are unchanged
