## 1. Pairing and route isolation

- [x] 1.1 Resolve and validate desktop Relay fragments, preserve legacy pairing and add split-origin regression tests.
- [x] 1.2 Remove Relay credentials from LAN probes, requests and streams. Add header assertions.

## 2. Native direct path

- [x] 2.1 Bundle the shared browser peer in an isolated local WebKit adapter and cover cancellation and candidate filtering.
- [x] 2.2 Connect Swift signaling, verified route selection, request retries and stream resumption to the active host.
- [x] 2.3 Add the opt-in control, active route status and lifecycle cleanup. Update the transport guide.

## 3. Validation

- [x] 3.1 Check affected TypeScript tests, WebCore build and repository gates.
- [ ] 3.2 Run Swift tests and an unsigned iOS simulator build on macOS.
- [ ] 3.3 Verify desktop invitation, chat, live output, host switching and fallback on a physical iPhone using Wi-Fi and cellular. Record route and timing separately.

## Local evidence

- PASS on Windows for eight browser and bridge tests, the iOS RTC resource build, a synthetic channel exercising the built script, WebCore manifest verification, remote typecheck, scoped lint, formatting, seams and i18n.
- PASS in a clean Windows worktree with frozen dependencies for format, lint, both Knip checks, typecheck across 37 packages and all 10 selected tests. The zero-telemetry, seams and i18n checks also passed.
- Regenerating WebCore and the RTC bundle in that worktree produced no changes. Existing build outputs in the original checkout were left untouched.
- NOT_RUN for Swift tests, Xcode build and phone acceptance. The Windows checks do not establish native connectivity or latency.
