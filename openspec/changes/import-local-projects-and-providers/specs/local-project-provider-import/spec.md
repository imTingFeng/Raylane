## Purpose

Let a Windows user start new Raylane threads with selected projects and providers from the same user's combined Raylane profile. Keep historical sessions outside the new workspace.

## ADDED Requirements

### Requirement: Local read-only preview

The Server SHALL restrict discovery to the current user's local combined profile, validate that the source and destination are distinct, and show selectable projects and provider templates without modifying either profile. The preview SHALL exclude chat history, prompts, private skill and memory text and secret values.

#### Scenario: Both applications exist on the same computer

- **WHEN** the local user opens Import from Raylane in the paired Raylane installation
- **THEN** the preview identifies the source and destination and shows separate provider and project lists, counts, conflicts and setup needs
- **AND** it preselects eligible active project folders, keeps temporary workspaces opt-in and excludes deleted projects
- **AND** cancelling leaves both profiles unchanged.

#### Scenario: Wrong host or unsafe source

- **WHEN** a remote caller attempts discovery, the source aliases the destination, or the source is unreadable or incompatible
- **THEN** the Server refuses the affected operation with an actionable reason, discloses no source records to an unauthorized caller and performs no import.

### Requirement: Explicit approval of the selected data

The system SHALL apply only a reviewed selection through the existing local high-risk approval boundary. It SHALL refuse expired, rejected or stale requests, preserve unrelated target state, and never copy the source database or import conversations.

#### Scenario: First use and an approved selection

- **WHEN** a local user with a paired Client selects both categories or just one and confirms the reviewed changes
- **THEN** the approved operation creates only selected and eligible provider or project entries without needing an old thread or a provider turn
- **AND** no historical thread, turn, message, approval, native continuation, automation, attachment or pairing credential is imported.

#### Scenario: Invalid request or changed mapping

- **WHEN** a request lacks authority, has expired, is rejected, or the approved source or destination mapping changes
- **THEN** no stale selection is applied and a new review is required for changed data
- **AND** unauthorized callers cannot enqueue an approval.

### Requirement: Provider identity and readiness

The system SHALL preserve safe provider metadata, distinguish instances of the same driver, and map model preferences only to valid target providers. It MUST NOT copy or expose API keys, CLI credential files, tokens, arbitrary commands or secret environment values.

#### Scenario: Existing native provider and an account needing setup

- **WHEN** one selected provider is available through its original local CLI home and another requires credentials or an unavailable driver
- **THEN** the user can choose the verified local provider for a new thread
- **AND** the other instance remains visibly unavailable until configured, with no silent assignment to a different account or paid fallback.

#### Scenario: Conflicts and disabled providers

- **WHEN** an existing target name is ambiguous, its driver differs, or a source provider was disabled
- **THEN** the preview requests an explicit mapping or skips the conflict, preserves the target, and never enables a disabled source automatically.

### Requirement: Safe project recreation and retries

The system SHALL reuse canonical local workspace paths and create independent project records through the normal project service. It SHALL preserve supported display metadata, valid tracked folders, hierarchy and mapped model selections. It SHALL avoid automatic execution of project scripts, pulls or workspace setup.

#### Scenario: Missing roots and repeated imports

- **WHEN** a selection includes an existing root, an unavailable folder, a child project and a new valid folder
- **THEN** existing roots are reused without overwriting target settings, unavailable paths are reported without creating directories, and eligible projects are added once with valid parent references
- **AND** a retry after interruption returns separate created, reused, skipped and failed outcomes without duplicating records or changing pre-existing conversations.

### Requirement: Fresh conversation with native context

A new conversation SHALL use the chosen target provider and the imported workspace through the provider's normal context discovery. It MUST NOT resume or seed from an old conversation. The feature SHALL distinguish available context from unverified or missing context.

#### Scenario: Same user and same Codex home

- **WHEN** a user opens an imported project, starts a new Codex thread and asks for an existing test memory and project skill
- **THEN** the session can use the expected test memory, skill and project instructions through the original home and working directory
- **AND** the project begins with an empty timeline, no old continuation identifier and no source conversation entries, including after restart.

#### Scenario: Different provider profile or machine

- **WHEN** the selected provider uses an isolated home or its required files are absent on the Server computer
- **THEN** the user sees what needs attention and the system does not copy memory, modify a CLI home, or claim another machine's context is available.
