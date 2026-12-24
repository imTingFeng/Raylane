# Implementation and acceptance

## 1. Source and eligibility

- [x] 1.1 Add scoped preview, selection, mapping and result schemas. Advertise support through the existing plugin surface. Verify older hosts remain compatible.
- [x] 1.2 Read the local combined provider subset and project columns only. Test a running source with committed WAL records, absent data, unsupported schemas, unsafe aliases and unchanged source files.
- [x] 1.3 Classify local provider homes, authentication requirements, duplicate roots, missing directories, excluded temporary workspaces, parent relationships and tracked folders without reading private content.

## 2. Reviewed import

- [x] 2.1 Gate preview and apply by verified local authority. Bind the reviewed selection to current source and target data. Test rejection, expiration, stale mappings, remote access, auditable approval and setup before the first provider turn.
- [x] 2.2 Reuse provider sanitization and mutation services. Preserve existing instances, handle disabled and ambiguous entries, map safe model preferences, and surface unavailable accounts without copying credentials.
- [x] 2.3 Recreate selected project metadata through project commands. Test provider-only, project-only and joint selection, interrupted retries and conflicts. Verify no new folders, scripts, automated pulls, prior threads, session bindings or changes to existing target conversations.
- [x] 2.4 Add preview, selection, review, per-item outcomes, retry and open-project actions to V2 settings. Cover empty states, unavailable hosts and ten UI locales.

## 3. Validation and handoff

- [x] 3.1 Run isolated service, control-plane, browser and packaged Electron tests. Verify a fresh conversation in the original workspace, a restart, repeated import and no historical timeline.
- [x] 3.2 Verify native context with controlled memory, project instruction and skill markers in a fresh provider thread. Separate CLI discovery, actual retrieval and any unverified provider cases. Do not use private user content as a fixture.
- [x] 3.3 Run focused tests, affected type checks, formatting, lint, Knip, translation, seam, zero-telemetry and OpenSpec checks. Update the operator guide.
- [x] 3.4 Build and verify a separate unsigned Windows x64 preview locally. Preserve prior installers and live profiles. Report coverage, import limitations and any remaining setup steps.

## Local verification for 0.1.0-local.26

- 78 service and shared tests and 27 browser tests passed. The packaged Windows replay lab verified review cancellation, confirmation, an empty timeline, creation of a new turn, approval, Client restart and duplicate-free import. The test compared the settings, database and committed WAL bytes before and after import.
- A separate Codex CLI 0.177.3 test used a disposable native home, a test project and a loopback Responses endpoint. The CLI listed the two test skills. The first model request from the packaged app contained the expected memory summary, project instruction, user skill and project skill markers. This verifies delivery to the model boundary. It does not establish how an external model would use them. Other provider runtimes were not exercised for native context.
- Isolation exception during diagnosis. One earlier test launch resolved the current Windows user's native Codex home even though its Raylane profiles were disposable. The turn was cancelled, the provider session stopped and the test Server exited. Native history or usage may remain. The repeat used a preconfigured test-only provider that pinned the executable, verified the home and forced a loopback endpoint. The regular replay lab checks the enabled provider list before sending.
- The Windows wizard ran with a private registry and desktop. The released local file was extracted and compared with the tested payloads. No live Raylane import, installation into the operator's Windows profile or publication was performed.

See the [operator instructions](../../../docs/raylane/windows-component-preview.md#import-local-projects-and-providers) and the matching local verification JSON beside the installer.
