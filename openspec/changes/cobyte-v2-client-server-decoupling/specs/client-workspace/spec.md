## ADDED Requirements

### Requirement: Independent development builds

A developer SHALL be able to build the backend without the Web or desktop build, and each client without a backend build. Existing combined distributions SHALL continue to bundle the matching assets.

#### Scenario: Standalone host

- **WHEN** the server-only build runs beside a previously built Web application
- **THEN** it SHALL provide APIs without discovering the neighboring application's assets

#### Scenario: Standalone clients

- **WHEN** Web or a client-only desktop starts with no server on its own origin
- **THEN** it SHALL offer pairing or open the saved catalog without taking local ownership
- **AND** a normal desktop launch SHALL retain its saved local execution preference
- **AND** the client-only desktop SHALL isolate its profile and connection catalog from the combined application
- **AND** it SHALL load its built client even if the launching shell has an unrelated Vite development URL

### Requirement: The V2 workspace operates on real scoped data

The client SHALL use the authenticated server and the existing command and stream runtime. It SHALL preserve draft and task identity across navigation, fail visibly when unavailable and never substitute local demonstration messages for a server response.

#### Scenario: Working conversation

- **WHEN** a user selects a project and provider, composes a message and starts a turn
- **THEN** the request SHALL target that project and environment
- **AND** the conversation SHALL show streamed content, tool output, questions, approval requests and the resulting status

#### Scenario: Concurrent activity

- **WHEN** a user changes threads during execution or loses a connection with a queued prompt
- **THEN** the prompt, draft, active turn and pending actions SHALL remain scoped to their owning thread
- **AND** reconnecting SHALL NOT start a duplicate turn

#### Scenario: Related sessions

- **WHEN** an authorized user opens a side chat, provider subagent or delegated task
- **THEN** the available actions SHALL follow the actual relationship and permissions
- **AND** a result brought back to the parent SHALL preserve its routing and queue state

#### Scenario: Basic development tools

- **WHEN** a user inspects changes or opens a terminal
- **THEN** the selected thread's machine and working directory SHALL determine the target
- **AND** the browser SHALL NOT require Electron privileges for these operations
