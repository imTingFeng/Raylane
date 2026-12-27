# Repository governance

Branch from `main` and target `main` with a short-lived branch. All changes, including documentation, AI proposals and release version updates, go through a PR with CI and maintainer confirmation before squash merge. A developer's local commit does not change hosted rules.

## Read-only preflight

Run from a checkout with an authenticated GitHub CLI. The audit sends only GET requests to GitHub for `imTingFeng/Raylane`. It prints the status of controls, never Git identities or raw API errors.

```sh
node .github/scripts/audit-repository.cjs
```

To check the local author and committer too, set `RAYLANE_EXPECTED_GIT_EMAIL` to your personal Git email in the current shell. The check uses the effective identities, including overrides. Check your GitHub squash author separately. Never commit local identity settings, personal inventories or machine paths. A squash merge preserves existing historical objects, including old author metadata.

- Exit 0 means the inspected controls match. Exit 1 reports missing controls. Exit 2 means at least one request or identity check was inconclusive. Check authentication, permissions and connectivity before rerunning.
- The audit reports Discussions, automatic branch deletion after merge and auto-merge for review. A missing value for those informational settings does not block the audit.
- The branch checks inspect active rulesets on `main`. Review classic protections, bypass actors, permitted check sources, exemptions and administrator permissions separately. A protected flag alone does not prove that a PR or a particular check is required.
- CI runs fixture tests only. Hosted settings must be checked by a maintainer with adequate read access. Do not pass an administrative token to an untrusted PR.

## Before changing hosted settings

1. Verify the exact `Check` job is produced for code and documentation PRs against `main`. Confirm a failing PR cannot land. Require PRs, `Check`, blocked force pushes and blocked deletions. Allow only squash merges. Confirm a maintainer can still review and land the change without relying on self-approval or bypass.
2. Check issue labels, private reporting and actual mail delivery. Retain the current [email fallback](../../.github/SECURITY.md) until any new address has been provisioned and tested. Leave work addresses out of future commits. Verify secret scanning and push protection separately.
3. Verify the release app can create the version PR and its checks run. Confirm the release branch is protected. Check each workflow caller before retiring inherited automation.

## Main branch transition

The cutover carries the reviewed Raylane tree at `c4fc210b` onto `main` at `45227469`. The only change unique to the old main history, the repository owner correction, was already present as the patch-equivalent `4e0b548e`. Local recovery branches `backup/pre-cutover-main-45227469` and `backup/pre-cutover-develop-c4fc210b` retain the original tips. Do not reset the protected branch. Propose any recovery through a new PR.

Before retiring the old integration ref, verify the merged tree, open PR targets, local checkouts, active rules and production automation. Check any external consumers separately. The [workstation acceptance checklist](../raylane/raylane-adoption-plan.md) tracks installation and migration independently of the source transition.
