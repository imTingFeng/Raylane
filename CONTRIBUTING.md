# Contributing to Raylane

We welcome focused fixes, plugins, translations and documentation. Read the [code of conduct](CODE_OF_CONDUCT.md) and search the [issue tracker](https://github.com/imTingFeng/Raylane/issues) before opening a new report. Use the [private security channels](.github/SECURITY.md) for suspected vulnerabilities.

## The best way to help

Reproduce a bug on a supported build, add a minimal example to an existing Issue or improve a guide. Open an Issue for a bug, feature, substantial refactor or technical debt proposal. Include the problem and expected outcome. Small editorial corrections can go straight to a PR.

## Rules for a PR

<a id="prior-approval"></a>
<a id="vouched-features"></a>

### Agree on scope

Discuss features, new providers, architectural changes and platform support with a maintainer before implementing them. A proposal does not guarantee acceptance. Maintainers decide product direction, architecture, merges and releases. Existing [triage rules](.github/workflows/pr-limits.yml) remain in the repository while governance changes are reviewed.

<a id="one-problem"></a>

### One problem per PR

Every change, including maintainer, AI and documentation changes, goes through a PR with passing CI and maintainer confirmation before squash merge. Branch from `develop` until a protected-main transition is approved and complete. Use a short-lived branch and an English Conventional Commit title such as `fix(web): restore thread selection`. CI accepts `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` and `test`, with an optional scope and breaking-change marker. The required `Check` includes title validation, plugin boundaries, zero telemetry and translation checks even on documentation-only PRs. Include all required contract, platform, test and documentation changes for one problem. Keep unrelated cleanup separate.

<a id="verification"></a>

### Show that it works

Give the reproduction steps, test commands, results and known gaps. Follow [the verification guide](AGENTS.md#verification). Distinguish local checks from CI, installed builds and physical device tests. Attach redacted UI evidence to the PR when relevant. Do not commit PR screenshots, tokens or personal data.

<a id="models"></a>

### Agent contributions

Identify the model and harness used. Review the changes yourself, verify the output and remain responsible for the submission. All changes, including agent-authored patches and documentation, require review, CI and maintainer approval before merging.

<a id="open-pr-limit"></a>
<a id="conflict-window"></a>
<a id="closure-and-reconsideration"></a>

### Review and follow-up

Keep your PR mergeable and avoid duplicate submissions. Follow automated triage messages and ask about a closure on the existing PR. If the scope changes, update the linked Issue before expanding the patch.

## Forks and branding

Forks must use their own branding and make their independent status clear. See the [trademark policy](TRADEMARK.md) and [license](LICENSE) before distributing a fork.

## Setup

See the [development runbook](docs/operations/00_development.md#first-checkout).
