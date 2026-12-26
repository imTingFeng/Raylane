# Raylane open-source development and release plan

[简体中文](./open-source-release-architecture.zh-CN.md) · 2026-12-25 · `imTingFeng/Raylane`

Until the reviewed cutover is approved and complete, follow [AGENTS.md](../../AGENTS.md) and the [current development workflow](../../.agents/skills/raylane-dev-workflow/SKILL.md). Hosted permissions, CI settings, signing and publication require separate verification.

## 1. Maintainer decisions

The [phase-one record](./phase-one-decisions.md) expands these decisions and separates completed checks from planned work. For the first cutover and routine PRs, use squash merges after review and maintainer confirmation.

- **Development** will converge on one long-lived branch, `main`. Use short-lived branches, pull requests, required CI and squash merges for everyday work, including maintainer changes. Until cutover, branch from `develop`.
- **Domain** is `raylane.didyou.eat` under the existing domain. Hosting and download routes are still proposals.
- **Windows** will lead with the [selectable component installer](./windows-component-preview.md). A user must be able to install just Client to connect to an existing Server. Keep Server-only and combined installations.
- **Signing** requires verification of Apple Developer access. The proposed Windows route is [SignPath Foundation](https://signpath.org/). Neither approval nor signing has been verified.
- **npm** setup is outstanding. Check the CLI name and organization separately before publication. Further implementation, account changes and publishing are deferred.

## 2. Resume on another machine

| Snapshot on 2026-12-25                            | Evidence and next check                                                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `origin/main` · `45227469`                        | Default branch, still CoByte. One unique commit adjusts the CI owner. Preserve its intent during integration.                                                       |
| `origin/develop` · `a92b23aa`                     | Raylane integration base, 109 unique commits relative to main. These branches diverged.                                                                             |
| `origin/chore/raylane-brand-cleanup` · `8493e7b4` | Ten unique patches since `25274c87` across 349 files. Review brand changes, Windows tests, Chromium isolation and the recorded failures before repeating this work. |
| `chore/test-selective-migration` · `48ac4519`     | Original host only. On 2026-12-26 the receiving checkout lacked this commit. Verify recovery separately under A02.                                                  |
| `origin/chore/archive-release-plan` · `189d2809`  | Documentation based on `a92b23aa`. Includes the first archive `0b5eff19`. Reconcile three files with the brand audit under A01.                                     |

Start with a clean checkout and verify that `origin` points to `imTingFeng/Raylane` before fetching. If using the offline bundle, follow its recovery note first.

```sh
git status --short --branch
git remote -v
git ls-remote --symref origin HEAD "refs/heads/*"
git fetch origin
git rev-list --left-right --count origin/main...origin/develop
git log --oneline origin/develop..origin/main
git cherry -v origin/develop origin/chore/raylane-brand-cleanup
git branch -a --contains 48ac4519
```

The original left/right counts were `1 109`. Recalculate after fetching. A missing test object in a fresh GitHub clone is expected. Check the bundle before recreating it. Review the two side branches separately. Keep local profiles, credentials and installed binaries out of the handoff.

## 3. npm registry snapshot

Anonymous reads of [the public registry](https://registry.npmjs.org/) on 2026-12-25 returned HTTP 404 for `raylane`, `@raylane/cli`, `@raylane/plugin-sdk`, `@raylane/plugin-ui-renderer` and `/-/org/raylane/package`. The query `/-/v1/search?text=raylane&size=5` returned zero results. **Availability, ownership of the scope and permission to publish remain unknown.**

- Target the thin CLI launcher from `scripts/build-npm-launcher.ts` as `raylane`. If blocked, evaluate `@raylane/cli` or `raylane-cli` with the same executable name. Confirm any substitution first.
- Check the authenticated npm account, 2FA, organization membership and permissions. Create the organization only if needed and approved. Keep workspace manifests private. Verify prepared SDK packages with `node scripts/verify-public-sdk-pack.ts`. This check does not publish.
- Verify trusted publishing against the exact repository, workflow and environment. The CLI uses `release.yml` / `production` and the SDKs use `publish-sdk.yml` / `npm-sdk-publish`. Test provenance, install the packed CLI in a clean environment and check its version. Require separate approval for initial publication.

## 4. Repository audit and proposed changes

The remaining sections are recommendations. Recheck findings after reconciling the cleanup branch.

Review [all 22 workflows](../../.github/workflows) by purpose. Confirm callers and equivalent coverage before retiring anything.

| Group                    | Workflows                                                                                                                                                                                                    | Review                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR validation            | `ci.yml`, `agent-context-budget.yml`, `ios-swiftpm.yml`                                                                                                                                                      | The existing `Check` job aggregates results, including i18n via lint. Add seam, zero-telemetry and PR title checks. Verify path filters and skipped jobs. |
| Release                  | `release.yml`, `release-desktop.yml`, `publish-sdk.yml`, `release-ios-native.yml`                                                                                                                            | Replace the direct `git push origin HEAD:main` with a Release PR. Verify the Windows component build, signing, checksums and provenance.                  |
| Supporting tools         | `windows-tests.yml`, `thread-transfer-report.yml`, `pr-size.yml`, `issue-labels.yml`, `stale-needs-more-info.yml`, `publish-aur.yml`                                                                         | Retain useful reporting and triage. Assess which Windows suites can run reliably on PRs.                                                                  |
| Review for consolidation | `pr-vouch.yml`, `issue-vouch.yml`, `pr-limits.yml`, `desktop-macos-preview.yml`, `desktop-macos-preview-publish.yml`, `web-preview.yml`, `mobile-ios-shell.yml`, `release-mobile-ios.yml`, `pr-targeted.yml` | Check inherited moderation rules, preview consumers, mobile shell dependencies and targeted tests before removal.                                         |

- Review inherited contribution rules, `VOUCHED.td`, `TRIAGE_EXEMPTIONS.td`, issue and PR templates. Plan a code of conduct, CODEOWNERS, Dependabot, release categories, a changelog and a private vulnerability reporting route. Check availability of secret scanning, push protection and dependency review.
- Check the old domain, logos, security contacts, CLI examples and branding in both READMEs, both security policies, `TRADEMARK.md`, `docs/operations/03_release.md` and both install scripts. Remove personal machine details from public onboarding. Coordinate legacy `COBYTE_*` keys with repository settings. Check whether Clerk, Vercel, Discord and AUR steps are still needed.
- The current [release workflow](../../.github/workflows/release.yml) accepts manual Preview, Stable, Beta and Internal runs. It excludes Beta tags from its tag trigger and has no scheduled trigger. Check legacy nightly paths before cleanup. Beta and Internal derive versions by incrementing the desktop patch and appending channel, date and run number.

## 5. Proposed versions and distribution

Use SemVer during `0.x` development. Keep local versions separate. Consider `1.0.0` after component upgrades, SDK contracts and migration compatibility stabilize. Preserve the `databaseMigration` rollback guard. Existing `v0.1.0-preview.*` and `v0.1.0-plus.*` tags require upgrade tests before choosing the next number. The previously suggested `v0.1.0-beta.1` sorts below `v0.1.0-preview.27` and is not an approved upgrade target.

| Channel  | Target                                                                                                                |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| Stable   | `vX.Y.Z`, GitHub Latest, npm `latest`                                                                                 |
| Beta     | `vX.Y.Z-beta.N`, GitHub prerelease, npm `next`, opt-in updates                                                        |
| Internal | Private builds via [internal-release-relay](../../infra/internal-release-relay/README.md), isolated from public feeds |

Use GitHub Releases for public binaries, checksums and build provenance. Consider mirroring identical verified artifacts under `https://raylane.didyou.eat/releases/` via `RAYLANE_RELEASE_BASE_URL`. Serve tagged scripts at `/install.sh` and `/install.ps1`, a signed plugin catalog under `/plugins/`, protected internal updates under `/updates/`, and downloads and docs at `/`. Verify DNS, TLS, checksums and fallback before advertising these routes.

| Surface        | Proposed artifacts and acceptance                                                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64    | `vp run dist:components:win:x64`. Test all three choices, remote pairing without a local Server, add/remove, repair and independent role updates. Evaluate WinGet, Scoop and arm64 later. |
| macOS          | Separate signed and notarized DMG/ZIP builds for arm64 and optional x64. Consider Homebrew.                                                                                               |
| Linux          | Test x64/arm64 AppImage, deb and CLI archives. Evaluate AUR separately.                                                                                                                   |
| CLI and Server | Test npm launcher, standalone archives and install scripts. Consider a multi-architecture GHCR image.                                                                                     |
| Web and Remote | Check browser/PWA access to an existing Server, including remote reconnect. Evaluate static hosting separately.                                                                           |
| Native iOS     | Validate `eat.didyou.raylane` and three extensions. Keep TestFlight and App Store distribution independent of desktop releases.                                                           |

## 6. Proposed sequence

Use A01–A04 for stage 0 and A05 plus the proposed A08 transition for stage 1. Start the A06 plugin review and A07 clean-machine checks in parallel. Require both before stage 2. Confirm cutover timing separately and preserve the current CoByte remote connection.

- [ ] **0 · Reconcile.** Repeat section 2, review the cleanup branch and migration test separately and reproduce outstanding failures.
- [ ] **1 · Governance and CI.** Prepare focused PRs, review the existing direct release push and test required checks before enabling protection. Integrate the diverged histories through a reviewed PR with approval. Update the branch rules, development skill, workflow filters and seam base together. Verify protected `main`, required `Check`, blocked direct/force pushes and squash merges. Keep `develop` until all dependencies and recovery options are verified.
- [ ] **2 · Release rehearsal.** Verify npm permissions and package contents. Evaluate Release Please or Changesets for version and changelog PRs. Rehearse builds without publishing, test upgrade paths, signatures, checksums, provenance and the CLI. Keep signing requirements in place. Get explicit approval before tagging, publishing GitHub Releases or npm packages, or uploading to TestFlight.
- [ ] **3 · Hosting.** Test the mirror, scripts, private relay and signed plugin catalog. Add package managers only after the underlying artifacts pass installation tests.
- [ ] **4 · Platform distribution.** Follow up on SignPath, Apple provisioning, TestFlight and the public documentation site. Do not promise signed builds before validation.

See the [adoption checklist](./raylane-adoption-plan.md) and [cutover and recovery guide](./raylane-cutover.md) for machine-specific acceptance and rollback.
