# Raylane plugin distribution inventory

Baseline `a92b23aa`, reviewed 2026-12-26. The signed development catalog carries 22 version 1.0.0 entries targeting plugin API 1.0.0. The five shipped trees include four official extensions and one core importer. Seventeen extensions are on demand.

## Sources and ownership

The maintenance column identifies the repository component responsible for the integration. Maintainers for the missing source packages remain unconfirmed. All paths in the build column are relative to the repository or the directory named below.

| ID                               | Maintenance area    | Build input                                         | Delivery                                |
| -------------------------------- | ------------------- | --------------------------------------------------- | --------------------------------------- |
| `builtin.legacy-importer`        | Workspace migration | `plugins/plugin-legacy-importer/importer.ts`        | Core, bundled                           |
| `official.preview`               | Desktop preview     | Bundled wrapper                                     | Bundled                                 |
| `official.scm-github`            | GitHub SCM          | Bundled wrapper                                     | Bundled                                 |
| `official.scm-gitlab`            | GitLab SCM          | Bundled wrapper                                     | Bundled                                 |
| `official.snapshot`              | Desktop snapshots   | Bundled wrapper                                     | Bundled                                 |
| `official.context-xray`          | Token optimizer     | `plugins/plugin-token-optimizer/src/contextXray.ts` | On demand                               |
| `official.doc-office`            | Document viewers    | `packages/ui-modules/doc-office/index.tsx`          | On demand                               |
| `official.doc-pdf`               | Document viewers    | `packages/ui-modules/doc-pdf/index.tsx`             | On demand                               |
| `official.transport-dingtalk`    | Bot channels        | `channels/DingTalkChannelService.ts`                | On demand                               |
| `official.transport-feishu`      | Bot channels        | `channels/FeishuChannelService.ts`                  | On demand                               |
| `official.transport-napcat-qq`   | Bot channels        | `NapCatChannelService.ts`                           | On demand                               |
| `official.transport-qq-official` | Bot channels        | `channels/QqOfficialChannelService.ts`              | On demand                               |
| `official.transport-telegram`    | Bot channels        | `channels/TelegramChannelService.ts`                | On demand                               |
| `official.transport-wecom`       | Bot channels        | `channels/WeComChannelService.ts`                   | On demand                               |
| `official.provider-cursor`       | Cursor driver       | Missing archive builder                             | On demand, Windows x64 only in snapshot |
| `official.provider-fx`           | fx driver           | Missing archive builder                             | On demand                               |
| `official.provider-grok`         | Grok driver         | Missing archive builder                             | On demand                               |
| `official.provider-kiro`         | Kiro driver         | Missing archive builder                             | On demand                               |
| `official.provider-muse`         | Muse driver         | Missing archive builder                             | On demand                               |
| `official.provider-opencode`     | OpenCode driver     | Missing archive builder                             | On demand                               |
| `official.provider-pi`           | Pi driver           | Missing archive builder                             | On demand                               |
| `official.speech-native`         | Native speech       | Missing archive builder                             | On demand, Windows x64 only in snapshot |

The bot inputs live in `apps/server/src/plugins/`. Each wrapper comes from its ID directory under `apps/desktop/bundled-plugins/`. Repacking these checked-in manifests and entry files preserves their contents. It does not establish reproducible compilation of a separate upstream implementation.

## Release readiness

- `vp run dist:plugins:build` invokes the document, migration, Context X-Ray and bot builders. These account for ten archive outputs. Use a clean staging directory.
- `node scripts/sign-plugin-catalog.ts <directory> <https-base> --local-test --include-extensions` adds the four wrappers to a disposable build. Supply an empty destination for each wrapper. The importer comes from its own builder. Local partial builds cannot serve as release catalogs.
- Recover the eight missing builders or obtain approved, independently verified archives before signing a release. Verify target support for Cursor and speech per architecture. The development catalog points all seventeen on-demand entries at the old CoByte preview and the other five at a local Raylane build. Availability has not been established. Never rewrite URLs inside the existing signed envelope.
- Release signing requires all 22 IDs, compatible API versions, valid asset metadata and GitHub Releases URLs for `imTingFeng/Raylane`. A local tag or key cannot satisfy the release checks. Review the actual archive provenance, stage matching bundled files and verify the release public key independently before packaging. Publishing requires separate approval.
- For offline acceptance, run `node scripts/verify-offline-bundled.mjs <win-unpacked> <mirror>` with the exact signed archives. This checks Windows x64 compatibility and exercises PDF installation. Other platforms and live download availability require separate verification.
