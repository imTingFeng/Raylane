## ADDED Requirements

### Requirement: Resolve specialist work by deliverable

The host SHALL resolve an enabled named role using the current template and permitted overrides. Ordinary and ambiguous work SHALL keep existing tier semantics.

#### Scenario: Mixed visual and engineering task

- **WHEN** production, evaluation and tooling are delegated independently
- **THEN** the owner keeps core work, the visual reviewer receives a fresh read-only brief and the engineer receives only its assigned scope

### Requirement: Selectively share visual evidence

The host SHALL copy only selected, authorized images to a local task and SHALL reject requests that cannot satisfy the evidence boundary.

#### Scenario: Anonymous comparison

- **WHEN** two variants and an optional reference are supplied
- **THEN** only neutral candidate labels and a fixed comparison question are sent, without source names or prior conclusions
- **AND** dispatch does not count as proof of inspection or formal approval

### Requirement: Load applicable domain guidance

The host SHALL load relevant rules within a bounded budget without silently replacing mandatory instructions.

#### Scenario: A character for a game engine

- **WHEN** modeling, animation and engine delivery are requested together
- **THEN** the coordinator receives relevant quality and ownership checks and an unrelated task does not inherit them
