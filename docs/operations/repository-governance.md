# Repository governance

Until a reviewed cutover lands, branch from `develop`. All changes, including documentation, AI proposals and release version updates, go through a PR with CI and maintainer confirmation before squash merge. A developer's local commit does not change hosted rules.

## Read-only preflight

Run from a checkout with an authenticated GitHub CLI. The audit sends only GET requests to GitHub for `imTingFeng/Raylane`. It prints the status of controls, never Git identities or raw API errors.

```sh
node .github/scripts/audit-repository.cjs
```

To check the local author and committer too, set `RAYLANE_EXPECTED_GIT_EMAIL` to your personal Git email in the current shell. The check uses the effective identities, including overrides. Check your GitHub squash author separately. Never commit local identity settings, personal inventories or machine paths. A squash merge preserves existing historical objects, including old author metadata.

- Exit 0 means the inspected controls match. Exit 1 reports missing controls. Exit 2 means at least one request or identity check was inconclusive. Check authentication, permissions and connectivity before rerunning.
- The audit reports Discussions, automatic branch deletion after merge and auto-merge for review. A missing value for those informational settings does not block the audit.
- The branch checks inspect active rulesets on `main` and `develop`. Review classic protections, bypass actors, permitted check sources, exemptions and administrator permissions separately. A protected flag alone does not prove that a PR or a particular check is required.
- CI runs fixture tests only. Hosted settings must be checked by a maintainer with adequate read access. Do not pass an administrative token to an untrusted PR.

## Before changing hosted settings

1. Verify the exact `Check` job is produced for code and documentation PRs against each target. Confirm a failing PR cannot land. Require PRs, `Check`, blocked force pushes and blocked deletions. Allow only squash merges. Confirm a maintainer can still review and land the change without relying on self-approval or bypass.
2. Check issue labels, private reporting and actual mail delivery. Retain the current [email fallback](../../.github/SECURITY.md) until any new address has been provisioned and tested. Leave work addresses out of future commits. Verify secret scanning and push protection separately.
3. Verify the release app can create the version PR and its checks run. Confirm the release branch is protected. Check each workflow caller before retiring inherited automation.
4. To rehearse integration without touching either branch, verify the fetched tips, then run `git merge-tree --write-tree --name-only --no-messages origin/main origin/develop`. Exit 1 lists conflicts. This writes temporary Git objects only. On 2026-12-26, `45227469` and `4f4896ed` produced 19 conflicts across CI, contributor guidance, issue templates, relay files and build cache configuration. Recheck after each new tip.
5. For an authorized cutover, preserve a recovery reference, resolve and verify the candidate on a short-lived branch, then review its squash PR. Track the [remaining acceptance items](../raylane/phase-one-decisions.md#phase-one-acceptance-checklist), including recovery of the original importer test. Confirm installer and seam baselines, CI, SDK and release source branches, Dependabot and developer instructions before retiring `develop`. Update this audit's branch list in the same transition.
