# Raylane brand integration and platform checks

2026-12-26 · Local integration based on `develop` at `4f4896ed`, with selected changes from `chore/raylane-brand-cleanup` at `8493e7b4`. The [original audit](./brand-cleanup-audit.md) describes the earlier branch at its own baseline. The decisions below supersede that snapshot for this integration.

## Stage 6 · Integration decisions

The three-way comparison used `25274c87` as the common ancestor. Of 349 brand paths, 58 already matched the newer branch, 260 had no concurrent edits and 31 required individual decisions. These counts describe the input, before test repairs and documentation.

- Kept 14 overlapping files from the newer baseline, including opt-in desktop migration, Git preference fallback and tests, launcher recognition, AppArmor handling, security reporting and documentation updates. No automatic profile import was restored.
- Combined 17 overlapping files. Retained the collaboration messages in all ten web catalogs, the new desktop startup sequence and the server runtime fixes. Kept the Raylane CLI launcher discriminant aligned with its contract and updated the tunnel diagnostics.
- Preserved the newer plugin distribution checks and release rules. The older branch's package and signing checks are historical evidence. No new catalog was signed.
- Applied the parallel workspace's Issue and pull request preference handling and its regression tests. Read Raylane keys first and consult older keys only when absent. Writes target the Raylane keys. The old values stay untouched.
- Compiled the PTY trampoline from the checked-in Zig source with Zig 0.15.2 for wasm32-freestanding. The 117-byte output matches the brand branch and imports `env.raylane_write_pty`. The main Ghostty module was unchanged.

## Stage 7 · Test evidence

- Windows, Node 26.13.1. Before fixture changes, both `4f4896ed` and the integrated code reported the same 33 failures in the SSH and maintenance suites (26 shell cases and seven package ownership cases). The Windows fixes use native command suffixes, PATH separators and the expected npm prefix format. No maintenance case was dropped.
- The SSH cases that invoke a POSIX shell run on POSIX hosts. Script validation, parsing and tunnel state tests remain enabled on Windows. The combined Windows SSH, maintenance and CLI run passed 90 tests with 104 conditional skips.
- Issue and pull request preference tests and the real PTY ABI suite passed 54 tests together. The initial Windows integration batch passed 12 of 13 files, including the desktop migration, service, launcher, hot update and plugin distribution suites. Five subprocess cases in `scripts/check-changed.test.ts` exceeded 60 seconds. A retry passed 22 of 23. The Astro case took 69.6 seconds alone at the default limit. A timed run with a 240-second command-line limit passed in 55.14 seconds, including 38.02 seconds in the synchronous Node child and 5.86 seconds in Git. Both Knip invocations and the lint arguments were verified. The eight Node thread-transfer checks also passed.
- Git tests compare paths as emitted by Git, wait for the expected queue entries before checking concurrency, and tolerate a gate socket reset during intentional cancellation. These adjustments are confined to test fixtures.
- On Ubuntu 24.04 (WSL, Linux filesystem), both the clean baseline and the integrated snapshot passed 194 tests with one Windows-only skip. This covered the SSH shell cases, CLI and maintenance resolver. The focused Vitest fixture used repository sources and dependencies, including the server SSH helper, and a local Node 26.13.1 runtime linked to its private libatomic. It did not contact a production SSH host.
- The eight selected Git cases initially had six failures. After the changes, seven passed together. The long-branch case exceeded 120 seconds in that group and passed alone in a 110-second run with a command-line timeout of 600 seconds. The repository timeout is unchanged.
- Formatting, lint, all 37 typecheck tasks, Knip, seams, zero telemetry and i18n passed. The packaging verifier accepted the checked-in local-test registry signature and the five bundled trees. This does not validate production signing.

## Open checks

Run the full `vp run check:changed` against the updated integration base before pushing. Track the broader Git, storage cleanup, checkpoint and Codex probe cases separately from these targeted results. Installed Windows components, native Apple builds and signing, external services, and a real migration and recovery remain separate acceptance items. Keep the original brand branch and the independent migration work intact.
