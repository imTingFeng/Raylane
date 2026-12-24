# Local import design

## Scope and ownership

The **Server computer** owns project paths, provider installations and native context. The first target is a local, paired Raylane Client and Server on Windows under the same user as the combined Raylane installation. This also works on a company PC that already has its own combined profile. An independent Client connected elsewhere must not scan the Client computer or expose host paths remotely.

The operator starts from **Settings → Configuration sync → Import from Raylane**. Discovery is optional and explicit. No setup wizard, background scan, automatic import or new shared profile is needed. Show the target Server, source folder, per-category selection, provider mapping, readiness and per-row outcome. Offer **Open project** and the normal **New thread** action after successful import.

## Source and boundaries

- Resolve the combined user's `~/.raylane/userdata` as the default source and the actual standalone Server state directory as target. Compare canonical paths and directory identities. Refuse aliases, unsafe redirects, unexpected roots and unsupported layouts. Do not accept a caller-supplied arbitrary database path or access older legacy products.
- Read only the provider and model subset of `settings.json` through the current schema and redaction helpers. Use a bounded, read-only SQLite transaction against `projection_projects` with named columns for project metadata only. Include committed WAL rows without checkpointing, writing to the source or copying the database. If a safe snapshot cannot be read, show the error and allow a retry. Never query threads, messages, session stores or native credential files.
- Return only safe preview data. Keep selected IDs, mapping decisions and a fingerprint of relevant sanitized state in the pending operation. Revalidate scope, selection and fingerprints at approval time. Conversation activity alone must not invalidate the preview. Do not persist raw settings, memory text or secrets in approvals, logs or reports.

## Integration and authority

Use the existing plugin RPC, plugin handler and settings section seams (`rpc-plugins`, `plugins-rpc-handlers`, `ui-slots-v01`). Keep the shared selection and result schemas at the contract boundary. Advertise support so older Servers and combined builds keep their current behavior. Reuse portable provider sanitization and mapping logic without extending portable bundle v1 or invoking the whole-database legacy importer.

Require a verified local owner for discovery and application. Use the existing high-risk control-plane review, expiry, executor and audit path for changes. A local human must be able to review setup before the first provider turn. Keep privileged agent operations limited to the live local main session. Deny linked, delegated, read-only and unauthorized callers before approval creation. No unattended import, new generic file RPC or direct settings/database edits.

## Mapping and failure behavior

1. Match a provider by verified instance identity and driver. Require review for ambiguous matches and protect existing target configuration. Keep safe names, colors, model preferences and eligible model defaults. Keep previously disabled entries disabled. Never turn on extra credit spending, accept custom executables from source, or silently switch accounts. Use normal provider status checks for authentication. A missing driver, secret, runtime or private profile yields a clear setup action. Apply only approved safe changes with the provider service.
2. Match projects by canonical Windows root including case and directory aliases. Exclude deleted projects, keep scratch and archived projects opt-in, and flag missing paths. Use fresh target IDs for new projects, translate parents before children and validate tracked folders. Show an explicit skip or a top-level choice if a parent is missing. Use normal project create/update operations with directory creation disabled. Preserve safe icons, titles, pin state and local/worktree preferences. Omit scripts, auto-pull, unsafe paths and unresolvable provider references.
3. Preflight both sections before any mutation. Record per-item completion and use stable command IDs for retries. Report partial success accurately and let the user retry pending entries. Never remove existing target state to implement rollback. Keep new projects empty until the user starts a thread. A provider-only selection never creates a project, and a project-only selection never edits provider settings.

## Memory and skills

Retain the provider's resolved home, workspace root and normal policy. Codex direct mode usually resolves to `~/.codex`. An authentication overlay may have separate memories even when skills are shared. Do not change the overlay or mix accounts. Use existing discovery in the selected working directory, including native project instructions. Claude, Antigravity and ACP instances use their own lookup rules. A readiness indicator must distinguish a discovered path, provider-reported skills and actual retrieval in a fresh thread. Never copy or inject instruction or memory files as a substitute for native discovery.

## Verification and delivery

Use disposable source and target profiles, a private Windows hive and isolated native homes. Include source-only conversation markers and test-only memory and skill markers. Verify source immutability, no imported conversations, duplicate-free retries, explicit approval, native discovery, new-thread operation and restart. Deterministic replay can test orchestration. Only a real provider run can establish native model retrieval, and any unrun provider check must remain visible. See the [checklist](tasks.md). Keep the existing unsigned preview available. Do not install into the operator's profile, publish or migrate live data as part of building the feature.
